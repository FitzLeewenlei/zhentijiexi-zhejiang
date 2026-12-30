import { readFile } from 'node:fs/promises';
import { schemaInfo, userIdType, wordColumns, wordbookConstraints, existingDefinition, requireWritable, reviewColumns } from './schema.js';

const auxiliary = [
  ['account_access', '010_account_access.sql', ['user_id','disabled','expires_at','last_login','practice','analysis','wordbook','provinces','revision'], ['user_id']],
  ['word_marks', '009_word_marks.sql', ['user_id','word','color'], ['user_id','word']],
  ['practice_sheets', '008_practice_sheets.sql', ['user_id','exam_year','unit_id','revision','sheet','updated_at'], ['user_id','exam_year','unit_id']],
  ['sessions', '003_sessions.sql', ['id','user_id','expires_at'], ['id']],
  ['wordbook_imports', '004_wordbook_imports.sql', ['user_id','import_id','added'], ['user_id','import_id']],
  ['user_settings', '005_user_settings.sql', ['user_id','sidebar','pos','revision','updated_at'], ['user_id']],
  ['d1_accounts', '006_d1_accounts.sql', ['legacy_id','user_id','username','username_norm','source_digest','source_updated_at','last_login_at','email','email_verified_at','data_revision','data_updated_at'], ['legacy_id']]
];

export const teachingTables = [
  ['classes','016_classes.sql','id,name,created_at'],
  ['class_members','017_class_members.sql','id,class_id,user_id,joined_at'],
  ['access_templates','018_access_templates.sql','id,name,rights,validity'],
  ['activation_cards','019_activation_cards.sql','id,digest,suffix,template_name,rights,validity,class_id,expires_at,redeemed_at,redeemed_by,revoked'],
  ['lesson_versions','020_lesson_versions.sql','id,lesson,revision,enabled,body,actor,created_at'],
  ['assignments','021_assignments.sql','id,class_id,title,lesson,edition,deadline,closed,created_at'],
  ['quiz_attempts','022_quiz_attempts.sql','id,user_id,lesson,edition,assignment_id,request_id,answers,answered,correct,graded,created_at'],
  ['review_questions','023_review_questions.sql','id,user_id,lesson,number,wrong_count,last_answer,mastered,updated_at'],
  ['lesson_feedback','024_lesson_feedback.sql','id,user_id,lesson,message,resolved,created_at'],
  ['study_minutes','025_study_minutes.sql','id,user_id,minute_key']
];

export async function planSchema(db) {
  const plan = [];
  const { users, words } = await schemaInfo(db);
  const idType = users.size ? userIdType(users) : 'bigint unsigned';
  async function create(file) {
    const sql = await readFile(new URL('../db/' + file, import.meta.url), 'utf8');
    plan.push(sql.trim().replaceAll('{{USER_ID_TYPE}}', idType));
  }
  const [engines] = await db.query(`
    SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN
    ('users','wordbook_items','sessions','wordbook_imports','user_settings','d1_accounts','auth_throttle','practice_sheets','word_marks','account_access','site_access','registration_codes','admin_events','admin_accounts','admin_sessions','classes','class_members','access_templates','activation_cards','lesson_versions','assignments','quiz_attempts','review_questions','lesson_feedback','study_minutes')`);
  if (engines.some(table => table.engine !== 'InnoDB')) throw new Error('All account tables must use InnoDB');
  if (!users.size) {
    if (engines.length) throw new Error('Account tables exist without users; review schema');
    await create('001_users.sql');
  } else {
    for (const column of ['username', 'password_hash', 'created_at']) {
      if (!users.has(column)) throw new Error('Missing users.' + column);
    }
    const usernameSize = Number(users.get('username').maxLength);
    if (!Number.isInteger(usernameSize) || usernameSize < 32) throw new Error('users.username must accept 32 characters');
    requireWritable(users, ['username','password_hash','created_at','updated_at'], 'users');
    const [indexes] = await db.query(`
      SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND NON_UNIQUE=0
      GROUP BY INDEX_NAME HAVING MAX(SUB_PART) IS NULL`);
    const unique = new Set(indexes.map(row => row.cols));
    if (users.has('username_key') && !/(?:VIRTUAL|STORED) GENERATED/i.test(users.get('username_key').extra)) {
      throw new Error('Existing users.username_key is not a generated column');
    }
    if (!(users.get('username').collation?.endsWith('_ci') && unique.has('username')) &&
        !unique.has('username_key')) {
      const [conflicts] = await db.query(`SELECT 1 FROM users GROUP BY CAST(LOWER(username) AS BINARY)
        HAVING COUNT(*) > 1 LIMIT 1`);
      if (conflicts.length) throw new Error('Existing usernames differ only in case; review conflicts');
      if (!users.has('username_key')) {
        if (usernameSize > 255) throw new Error('Review wide username column');
        plan.push(`ALTER TABLE users ADD COLUMN username_key VARCHAR(${usernameSize})
          CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin GENERATED ALWAYS AS (LOWER(username)) VIRTUAL, ALGORITHM=INSTANT`);
      }
      plan.push('ALTER TABLE users ADD UNIQUE KEY users_username_key_unique (username_key), ALGORITHM=INPLACE, LOCK=NONE');
    }
  }

  if (!words.size) {
    await create('002_wordbook_items.sql');
  } else {
    if (words.get('id')?.columnKey !== 'PRI' || !words.get('id')?.extra.includes('auto_increment') ||
        words.get('user_id')?.type !== idType || !words.has('word') || !words.has('created_at')) {
      throw new Error('Unsupported wordbook_items identity or timestamp columns');
    }
    const { indexes, foreignKeys } = await wordbookConstraints(db);
    if (!indexes.some(key => !Number(key.nonUnique) && key.columnsList === 'user_id,word' && key.prefixLength === null) ||
        !foreignKeys.some(key => key.columnName === 'user_id' && Number(key.sameDatabase) &&
          key.targetTable === 'users' && key.targetColumn === 'id' && key.onDelete === 'CASCADE')) {
      throw new Error('Review wordbook_items ownership foreign key and unique (user_id, word) index before migrating');
    }
    requireWritable(words, ['user_id','word','label','lemma',words.has('part_of_speech') ? 'part_of_speech' : 'pos',
      existingDefinition(words),'zh_context','created_at'], 'wordbook_items');
    const fields = {
      label: "VARCHAR(256) NOT NULL DEFAULT ''", lemma: "VARCHAR(256) NOT NULL DEFAULT ''",
      zh_context: 'MEDIUMTEXT NULL', ...reviewColumns
    };
    if (!words.has('part_of_speech')) fields.pos = "VARCHAR(64) NOT NULL DEFAULT ''";
    if (!existingDefinition(words)) fields.gloss = 'VARCHAR(255) NULL';
    const additions = Object.entries(fields).filter(([key]) => !words.has(key))
      .map(([key, type]) => 'ADD COLUMN ' + key + ' ' + type);
    if (additions.length) plan.push('ALTER TABLE wordbook_items ' + additions.join(', ') + ', ALGORITHM=INSTANT');
    else wordColumns(words);
  }

  for (const [name, file, columns, primary] of auxiliary) {
    if (!engines.some(row => row.name === name)) {
      await create(file);
      continue;
    }
    const [actual] = await db.execute(`SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?`, [name]);
    const [keys] = await db.execute(`SELECT INDEX_NAME AS name, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
      FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND NON_UNIQUE=0
      GROUP BY INDEX_NAME HAVING MAX(SUB_PART) IS NULL`, [name]);
    const [owners] = await db.execute(`SELECT 1 FROM information_schema.KEY_COLUMN_USAGE k
      JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
      WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME=? AND k.COLUMN_NAME='user_id'
      AND k.REFERENCED_TABLE_SCHEMA=DATABASE() AND k.REFERENCED_TABLE_NAME='users' AND k.REFERENCED_COLUMN_NAME='id'
      AND r.DELETE_RULE='CASCADE'`, [name]);
    if (columns.some(col => !actual.some(row => row.name === col)) ||
        (name === 'word_marks' && (actual.find(row => row.name === 'word')?.type !== 'varchar(80)' ||
          actual.find(row => row.name === 'color')?.type !== "enum('yellow','green','blue','purple','pink')" ||
          keys.some(row => row.cols !== 'user_id,word'))) ||
        actual.find(row => row.name === 'user_id')?.type !== idType || !owners.length ||
        !keys.some(row => row.name === 'PRIMARY' && row.cols === primary.join(',')) ||
        (name === 'd1_accounts' && !['user_id','username_norm'].every(col => keys.some(row => row.cols === col)))) {
      throw new Error('Existing ' + name + ' has incompatible columns, keys or ownership');
    }
  }
  if (!engines.some(row => row.name === 'auth_throttle')) await create('007_auth_throttle.sql');
  else await db.query('SELECT bucket,window_start,attempts FROM auth_throttle LIMIT 0');
  for (const [table, file, columns] of [
    ...teachingTables,
    ['site_access','011_site_access.sql','id,registration,guests,revision'],
    ['registration_codes','012_registration_codes.sql','id,digest,suffix,expires_at,created_at,used_by,revoked'],
    ['admin_events','013_admin_events.sql','id,actor,action_name,detail,created_at'],
    ['admin_accounts','014_admin_accounts.sql','id,username,password_hash,enabled,created_at,last_login'],
    ['admin_sessions','015_admin_sessions.sql','digest,admin_id,expires_at']
  ]) {
    if (!engines.some(row => row.name === table)) await create(file);
    else await db.query('SELECT ' + columns + ' FROM ' + table + ' LIMIT 0');
  }
  return plan;
}

export async function verifySchema(db) {
  const pending = await planSchema(db);
  if (pending.length) throw new Error('Pending schema changes: ' + pending.length);
  for (const name of ['wordbook_items', ...auxiliary.map(([name]) => name)]) {
    const [orphans] = await db.query(`SELECT 1 FROM ${name} t LEFT JOIN users u ON u.id=t.user_id WHERE u.id IS NULL LIMIT 1`);
    if (orphans.length) throw new Error('Orphaned user data in ' + name);
  }
}
