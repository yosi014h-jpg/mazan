// מעתיק את הקוד המשותף לפרויקט Apps Script. להריץ אחרי כל שינוי ב-schema.js, server-core.js או jwt.js.
// עובד בכל מערכת הפעלה (Windows / Mac / Linux): node build.js
'use strict';
var fs = require('fs'), path = require('path');
var root = __dirname;
[['app/js/schema.js', 'Schema.gs'], ['shared/server-core.js', 'ServerCore.gs'], ['shared/jwt.js', 'Jwt.gs'], ['shared/vapid.js', 'Vapid.gs'], ['shared/push-core.js', 'PushCore.gs']].forEach(function (p) {
  var src = fs.readFileSync(path.join(root, p[0]), 'utf8');
  fs.writeFileSync(path.join(root, 'apps-script', p[1]), '// נוצר אוטומטית מ-' + p[0] + ' — לא לערוך כאן\n' + src);
});
console.log('Apps Script עודכן');
