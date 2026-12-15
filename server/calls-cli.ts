import { join, resolve } from 'node:path';
import { grantCallAccess, listCallAccess, resolveCallUserIdentifier, revokeCallAccess } from './calls';
import { openDb } from './db';

// Управление доступом к экспериментальным звонкам:
//   npm run server:calls -- grant <userId | email | tg:<id>> [заметка]
//   npm run server:calls -- revoke <userId | email | tg:<id>>
//   npm run server:calls -- list

function main(): void {
  const [cmd, who, ...rest] = process.argv.slice(2);
  const db = openDb(join(resolve(process.env.DATA_DIR || '.data'), 'abax.db'));
  try {
    if (cmd === 'list') {
      const rows = listCallAccess(db);
      if (rows.length === 0) {
        console.log('Список доступа к звонкам пуст');
        return;
      }
      for (const r of rows) {
        const contact = r.email || (r.tg_id ? `tg:${r.tg_id}` : '-');
        console.log(`${r.user_id}\t${r.display_name}\t${contact}\t${r.note || '-'}`);
      }
      return;
    }
    if ((cmd === 'grant' || cmd === 'revoke') && who) {
      const user = resolveCallUserIdentifier(db, who);
      if (!user) {
        console.error('Пользователь не найден');
        process.exitCode = 1;
        return;
      }
      if (cmd === 'grant') {
        const note = rest.join(' ').trim();
        grantCallAccess(db, user.id, 'cli', note, Date.now());
        console.log(`Доступ к звонкам выдан: ${user.id} (${user.display_name})`);
      } else {
        const removed = revokeCallAccess(db, user.id);
        console.log(
          removed ? `Доступ к звонкам отозван: ${user.id}` : `У пользователя ${user.id} не было записи доступа`,
        );
      }
      return;
    }
    console.error('Использование: server:calls -- <grant|revoke|list> [userId|email|tg:<id>] [заметка]');
    process.exitCode = 2;
  } finally {
    db.close();
  }
}

main();
