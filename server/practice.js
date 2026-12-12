import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { Router, json } from 'express';
import { HttpError, invalid } from './errors.js';

const catalog = JSON.parse(await readFile(new URL('../dist/data/catalog.json', import.meta.url), 'utf8'));
const questions = new Map();

async function validAnswers(year, unit, answers) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return false;
  const key = year + '/' + unit;
  if (!questions.has(key)) {
    // year and unit have been matched against the original, server-owned catalog.
    const lesson = JSON.parse(await readFile(new URL('../dist/data/' + key + '.json', import.meta.url), 'utf8'));
    questions.set(key, new Map(unit === 'writing' ? [['writing', null]] :
      lesson.questions.map(q => [String(q.n), q.options ?? lesson.options ?? null])));
  }
  const keys = questions.get(key);
  return Object.entries(answers).every(([number, text]) => {
    const options = keys.get(number);
    return typeof text === 'string' && keys.has(number) &&
      (options ? Object.hasOwn(options, text) : text.length <= (unit === 'writing' ? 20000 : 3000));
  });
}

// Store only numeric paths relative to anchors on the original page, never HTML or SVG.
function validStrokes(rows) {
  if (!Array.isArray(rows) || rows.length > 3000) return false;
  let coordinates = 0;
  return rows.every(row => {
    if (!row || typeof row !== 'object' || Object.keys(row).length !== 4) return false;
    const { pin, color, width, points } = row;
    return Number.isInteger(pin) && pin >= 0 && pin < 20000 &&
      Number.isInteger(color) && color >= 0 && color <= 5 && [2,4,7,14].includes(width) &&
      Array.isArray(points) && points.length >= 2 && points.length % 2 === 0 &&
      (coordinates += points.length) <= 240000 &&
      points.every(n => Number.isInteger(n) && Math.abs(n) <= 10000000);
  });
}

export function practiceRouter(pool) {
  const router = Router();
  const route = '/:year/:unit';
  const ownership = 'user_id=CAST(? AS UNSIGNED) AND exam_year=? AND unit_id=?';
  router.all(route, (req, res, next) => {
    const { year, unit } = req.params;
    if (!Object.hasOwn(catalog, year) || !catalog[year].some(item => item.id === unit)) {
      throw new HttpError(404, 'UNKNOWN_PAPER', '未找到该试题。');
    }
    res.locals.key = [req.user.id, Number(year), unit];
    next();
  });

  async function load(key) {
    const [[row]] = await pool.execute('SELECT revision, sheet FROM practice_sheets WHERE ' + ownership, key);
    return row ?? { revision: 0, sheet: { answers: {}, strokes: [] } };
  }
  router.get(route, async (_req, res) => res.json(await load(res.locals.key)));
  router.put(route, json({ limit: '3mb' }), async (req, res) => {
    const { revision, answers, strokes } = req.body ?? {};
    if (!Number.isInteger(revision) || revision < 0 || revision >= 4294967295 ||
        !validStrokes(strokes) || !(await validAnswers(req.params.year, req.params.unit, answers))) {
      throw invalid('作答内容、笔迹或版本号无效。');
    }
    const key = res.locals.key;
    const sheet = { answers, strokes };
    const content = JSON.stringify(sheet);
    let saved;
    if (revision === 0) {
      try {
        await pool.execute('INSERT INTO practice_sheets(user_id,exam_year,unit_id,revision,sheet) VALUES (?,?,?,1,?)',
          [...key, content]);
        saved = true;
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;
      }
    } else {
      const [result] = await pool.execute(
        'UPDATE practice_sheets SET sheet=?, revision=revision+1 WHERE ' + ownership + ' AND revision=?',
        [content, ...key, revision]);
      saved = result.affectedRows === 1;
    }
    if (!saved) {
      // A lost HTTP response can cause the browser to resend an already committed draft.
      const current = await load(key);
      if (current.revision !== revision + 1 || !isDeepStrictEqual(current.sheet, sheet)) {
        throw new HttpError(409, 'SHEET_CHANGED', '另一台设备已更新本节，未覆盖云端。');
      }
    }
    res.json({ revision: revision + 1 });
  });
  return router;
}
