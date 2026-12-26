// מעלה את מספר הגרסה בשלושה מקומות יחד: sw.js (מטמון), js/build.js (הקוד שנטען), version.json (מה שבשרת)
var fs = require('fs'), path = require('path'), app = path.join(__dirname, '..', 'app');
var sw = fs.readFileSync(path.join(app, 'sw.js'), 'utf8'), m = /mazan-v(\d+)/.exec(sw), next = 'mazan-v' + (+m[1] + 1);
fs.writeFileSync(path.join(app, 'sw.js'), sw.replace(/mazan-v\d+/, next));
fs.writeFileSync(path.join(app, 'js', 'build.js'), fs.readFileSync(path.join(app, 'js', 'build.js'), 'utf8').replace(/mazan-v\d+/, next));
fs.writeFileSync(path.join(app, 'version.json'), '{ "build": "' + next + '" }\n');
console.log(next);
