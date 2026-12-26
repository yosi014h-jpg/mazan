/* main.js — חיבור המסכים והפעלה (בקובץ נפרד ולא כסקריפט מוטמע, בגלל מדיניות האבטחה) */
Object.keys(Stage2).forEach(function (k) { if (k !== 'actions') Screens[k] = Stage2[k]; });
App.boot();
