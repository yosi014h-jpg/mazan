// נוצר אוטומטית מ-app/js/schema.js — לא לערוך כאן
/*
 * schema.js — הגדרת הישויות, השדות והכותרות בעברית.
 * הקובץ משותף לאפליקציה (דפדפן), לשרת (Google Apps Script) ולבדיקות (Node).
 * כל שינוי כאן מחייב העתקה ל-apps-script/Schema.gs (הסקריפט build.sh עושה זאת).
 */
var SCHEMA = (function () {
  'use strict';

  // גרסת מבנה הנתונים. כל שינוי מבנה מעלה אותה ומוסיף מיגרציה ב-apps-script/Sheets.gs
  var SCHEMA_VERSION = 2; // 2: גיליון Rules, מדיניות תשלומים בקטגוריות, מזהה ייבוא בתנועות

  // ---------- גרסאות ותאימות בין האפליקציה לשרת ----------
  // APP_VERSION — גרסת הקוד (אותו קובץ נכנס גם לאפליקציה וגם לשרת, ולכן כל צד יודע את הגרסה של עצמו).
  // API_VERSION — גרסת הפרוטוקול. משנים רק כשהשרת והאפליקציה כבר לא מבינים זה את זה.
  // MIN_CLIENT_API — השרת מסרב לאפליקציה ישנה מזה.  MIN_SERVER_API — האפליקציה מסרבת לשרת ישן מזה.
  var APP_VERSION = '2.3.0-spike', API_VERSION = 2, MIN_CLIENT_API = 2, MIN_SERVER_API = 2;
  var UPDATE_SERVER_HOWTO = 'הבעלים צריך לעדכן את קוד השרת: בגיליון › תוספים › Apps Script › להדביק את הקבצים החדשים › Deploy › Manage deployments › עיפרון › Version: New version › Deploy. הכתובת לא משתנה והנתונים לא נמחקים. עד אז השינויים נשמרים במכשיר וממתינים.';
  var UPDATE_APP_HOWTO = 'צריך לרענן את האפליקציה: לסגור אותה לגמרי ולפתוח שוב (בדפדפן — רענון). השינויים שלא נשלחו שמורים במכשיר.';
  function serverInfo() { return { version: APP_VERSION, api: API_VERSION, schema: SCHEMA_VERSION }; }
  /** בצד השרת: האם האפליקציה ששלחה את הבקשה מתאימה? */
  function clientVersionProblem(req) {
    var api = +(req && req.api) || 0, v = (req && req.appVersion) || 'ישנה';
    if (api < MIN_CLIENT_API) return { code: 426, errorCode: 'client_old', error: 'גרסת האפליקציה במכשיר (' + v + ') ישנה מדי לשרת (' + APP_VERSION + '). ' + UPDATE_APP_HOWTO };
    if (api > API_VERSION) return { code: 426, errorCode: 'server_old', error: 'קוד השרת (' + APP_VERSION + ') ישן מהאפליקציה (' + v + '). ' + UPDATE_SERVER_HOWTO };
    return null;
  }
  /** בצד האפליקציה: האם השרת שענה מתאים? (שרת ישן לפני 2.2 לא מחזיר בכלל פרטי גרסה) */
  function serverVersionProblem(res) {
    if (res && (res.errorCode === 'client_old' || res.errorCode === 'server_old')) return { errorCode: res.errorCode, error: res.error };
    var s = res && res.server;
    if (!s || !(+s.api >= MIN_SERVER_API)) return { errorCode: 'server_old', error: 'קוד השרת (' + (s && s.version || 'לפני 2.2') + ') ישן מהאפליקציה (' + APP_VERSION + '). ' + UPDATE_SERVER_HOWTO };
    if (+s.api > API_VERSION || +s.schema > SCHEMA_VERSION) return { errorCode: 'client_old', error: 'השרת (' + s.version + ') חדש מהאפליקציה במכשיר (' + APP_VERSION + '). ' + UPDATE_APP_HOWTO };
    return null;
  }

  var ENUMS = {
    txType: { expense: 'הוצאה', income: 'הכנסה', transfer: 'העברה', refund: 'החזר' },
    status: { done: 'בוצעה', pending: 'ממתינה', expected: 'צפויה', skipped: 'דולגה' },
    accountType: { checking: 'עו״ש', cash: 'מזומן', savings: 'חיסכון', credit: 'כרטיס אשראי', other: 'אחר' },
    catKind: { expense: 'הוצאה', income: 'הכנסה' },
    frequency: { weekly: 'שבועית', monthly: 'חודשית', bimonthly: 'דו-חודשית', yearly: 'שנתית', custom: 'כל X ימים' },
    recType: { expense: 'הוצאה', income: 'הכנסה', transfer: 'העברה' },
    installmentPolicy: { single: 'תשלום אחד', allowed: 'פריסה אפשרית' },
    ruleSource: { learned: 'נלמד מתיקון', manual: 'ידני', import: 'מייבוא' },
    resolution: { open: 'פתוח', adjusted: 'נוצרה תנועת התאמה', fixed: 'תוקן ידנית', ignored: 'התעלמות' }
  };

  // שדות מטא — בסוף כל גיליון
  var META = [
    { key: 'id', he: 'מזהה', type: 'text' },
    { key: 'createdAt', he: 'נוצר', type: 'datetime' },
    { key: 'updatedAt', he: 'עודכן', type: 'datetime' },
    { key: 'createdBy', he: 'הוזן ע״י', type: 'text' },
    { key: 'updatedBy', he: 'עודכן ע״י', type: 'text' },
    { key: 'deviceId', he: 'מכשיר', type: 'text' },
    { key: 'version', he: 'גרסה', type: 'number' },
    { key: 'deleted', he: 'נמחק', type: 'bool' },
    { key: 'seq', he: 'רצף סנכרון', type: 'number' }
  ];

  var ENTITIES = {
    transactions: {
      sheet: 'Transactions', title: 'תנועות',
      fields: [
        { key: 'date', he: 'תאריך', type: 'date' },
        { key: 'time', he: 'שעה', type: 'text' },
        { key: 'type', he: 'סוג', type: 'enum', enumName: 'txType' },
        { key: 'amount', he: 'סכום', type: 'number' },
        { key: 'categoryId', he: 'מזהה קטגוריה', type: 'text' },
        { key: 'categoryName', he: 'קטגוריה', type: 'display', from: 'categoryId', entity: 'categories' },
        { key: 'subcategory', he: 'תת־קטגוריה', type: 'text' },
        { key: 'accountId', he: 'מזהה חשבון', type: 'text' },
        { key: 'accountName', he: 'חשבון', type: 'display', from: 'accountId', entity: 'accounts' },
        { key: 'toAccountId', he: 'מזהה חשבון יעד', type: 'text' },
        { key: 'toAccountName', he: 'לחשבון', type: 'display', from: 'toAccountId', entity: 'accounts' },
        { key: 'description', he: 'תיאור', type: 'text' },
        { key: 'notes', he: 'הערות', type: 'text' },
        { key: 'tags', he: 'תגיות', type: 'list' },
        { key: 'status', he: 'סטטוס', type: 'enum', enumName: 'status' },
        { key: 'fixed', he: 'קבועה', type: 'bool' },
        { key: 'essential', he: 'חיונית', type: 'bool' },
        { key: 'paidBy', he: 'מי שילם', type: 'text' },
        { key: 'shared', he: 'משותפת', type: 'bool' },
        { key: 'splitPercent', he: '% חלק המשלם', type: 'number' },
        { key: 'linkedId', he: 'תנועה מקושרת', type: 'text' },
        { key: 'refundAsIncome', he: 'החזר כהכנסה', type: 'bool' },
        { key: 'installments', he: 'מס׳ תשלומים', type: 'number' },
        { key: 'recurringId', he: 'מזהה תבנית', type: 'text' },
        { key: 'occurrenceDate', he: 'תאריך מופע', type: 'date' },
        { key: 'receiptUrl', he: 'קבלה', type: 'text' },
        { key: 'excludeStats', he: 'מוחרג מסטטיסטיקה', type: 'bool' },
        { key: 'isAdjustment', he: 'תנועת התאמה', type: 'bool' },
        { key: 'notDuplicate', he: 'אושר שאינו כפילות', type: 'bool' },
        { key: 'importRef', he: 'מזהה ייבוא', type: 'text' },
        { key: 'isSample', he: 'נתון דוגמה', type: 'bool' }
      ]
    },
    accounts: {
      sheet: 'Accounts', title: 'חשבונות',
      fields: [
        { key: 'name', he: 'שם', type: 'text' },
        { key: 'type', he: 'סוג', type: 'enum', enumName: 'accountType' },
        { key: 'openingBalance', he: 'יתרת פתיחה', type: 'number' },
        { key: 'openingDate', he: 'תאריך פתיחה', type: 'date' },
        { key: 'includeInTotal', he: 'נכלל במאזן', type: 'bool' },
        { key: 'creditLimit', he: 'מסגרת', type: 'number' },
        { key: 'safetyBalance', he: 'יתרת ביטחון רצויה', type: 'number' },
        { key: 'billingDay', he: 'יום חיוב', type: 'number' },
        { key: 'color', he: 'צבע', type: 'text' },
        { key: 'icon', he: 'אייקון', type: 'text' },
        { key: 'order', he: 'סדר', type: 'number' },
        { key: 'archived', he: 'בארכיון', type: 'bool' },
        { key: 'isSample', he: 'נתון דוגמה', type: 'bool' }
      ]
    },
    categories: {
      sheet: 'Categories', title: 'קטגוריות',
      fields: [
        { key: 'name', he: 'שם', type: 'text' },
        { key: 'kind', he: 'סוג', type: 'enum', enumName: 'catKind' },
        { key: 'icon', he: 'אייקון', type: 'text' },
        { key: 'color', he: 'צבע', type: 'text' },
        { key: 'essentialDefault', he: 'חיונית כברירת מחדל', type: 'bool' },
        { key: 'subcategories', he: 'תתי־קטגוריות', type: 'list' },
        { key: 'installmentPolicy', he: 'מדיניות תשלומים', type: 'enum', enumName: 'installmentPolicy' },
        { key: 'usefulLifeMonths', he: 'אורך חיים סביר (חודשים)', type: 'number' },
        { key: 'order', he: 'סדר', type: 'number' },
        { key: 'archived', he: 'בארכיון', type: 'bool' },
        { key: 'isSample', he: 'נתון דוגמה', type: 'bool' }
      ]
    },
    recurring: {
      sheet: 'Recurring', title: 'קבועות',
      fields: [
        { key: 'name', he: 'שם', type: 'text' },
        { key: 'type', he: 'סוג', type: 'enum', enumName: 'recType' },
        { key: 'amount', he: 'סכום', type: 'number' },
        { key: 'estimated', he: 'סכום משוער', type: 'bool' },
        { key: 'frequency', he: 'תדירות', type: 'enum', enumName: 'frequency' },
        { key: 'interval', he: 'כל כמה', type: 'number' },
        { key: 'dayOfMonth', he: 'יום בחודש', type: 'number' },
        { key: 'startDate', he: 'התחלה', type: 'date' },
        { key: 'endDate', he: 'סיום', type: 'date' },
        { key: 'accountId', he: 'מזהה חשבון', type: 'text' },
        { key: 'accountName', he: 'חשבון', type: 'display', from: 'accountId', entity: 'accounts' },
        { key: 'toAccountId', he: 'מזהה חשבון יעד', type: 'text' },
        { key: 'categoryId', he: 'מזהה קטגוריה', type: 'text' },
        { key: 'categoryName', he: 'קטגוריה', type: 'display', from: 'categoryId', entity: 'categories' },
        { key: 'subcategory', he: 'תת־קטגוריה', type: 'text' },
        { key: 'essential', he: 'חיונית', type: 'bool' },
        { key: 'notes', he: 'הערות', type: 'text' },
        { key: 'active', he: 'פעילה', type: 'bool' },
        { key: 'isSample', he: 'נתון דוגמה', type: 'bool' }
      ]
    },
    budgets: {
      sheet: 'Budgets', title: 'תקציבים',
      fields: [
        { key: 'categoryId', he: 'מזהה קטגוריה', type: 'text' },
        { key: 'categoryName', he: 'קטגוריה', type: 'display', from: 'categoryId', entity: 'categories' },
        { key: 'monthlyAmount', he: 'תקציב חודשי', type: 'number' },
        { key: 'isSample', he: 'נתון דוגמה', type: 'bool' }
      ]
    },
    funds: {
      sheet: 'Funds', title: 'קופות',
      fields: [
        { key: 'name', he: 'שם', type: 'text' },
        { key: 'targetAmount', he: 'סכום יעד', type: 'number' },
        { key: 'dueDate', he: 'תאריך יעד', type: 'date' },
        { key: 'saved', he: 'נצבר', type: 'number' },
        { key: 'monthlyOverride', he: 'הפרשה חודשית ידנית', type: 'number' },
        { key: 'notes', he: 'הערות', type: 'text' },
        { key: 'isSample', he: 'נתון דוגמה', type: 'bool' }
      ]
    },
    reconciliations: {
      sheet: 'Reconciliations', title: 'התאמות',
      fields: [
        { key: 'accountId', he: 'מזהה חשבון', type: 'text' },
        { key: 'accountName', he: 'חשבון', type: 'display', from: 'accountId', entity: 'accounts' },
        { key: 'date', he: 'תאריך', type: 'date' },
        { key: 'actual', he: 'יתרה בבנק', type: 'number' },
        { key: 'computed', he: 'יתרה מחושבת', type: 'number' },
        { key: 'gap', he: 'פער', type: 'number' },
        { key: 'resolution', he: 'טיפול', type: 'enum', enumName: 'resolution' },
        { key: 'note', he: 'הערה', type: 'text' },
        { key: 'isSample', he: 'נתון דוגמה', type: 'bool' }
      ]
    },
    rules: {
      sheet: 'Rules', title: 'כללי סיווג',
      fields: [
        { key: 'pattern', he: 'טקסט בתיאור (בית עסק)', type: 'text' },
        { key: 'categoryId', he: 'מזהה קטגוריה', type: 'text' },
        { key: 'categoryName', he: 'קטגוריה', type: 'display', from: 'categoryId', entity: 'categories' },
        { key: 'subcategory', he: 'תת־קטגוריה', type: 'text' },
        { key: 'essential', he: 'חיונית', type: 'bool' },
        { key: 'source', he: 'מקור', type: 'enum', enumName: 'ruleSource' },
        { key: 'hits', he: 'שימושים', type: 'number' },
        { key: 'lastUsed', he: 'שימוש אחרון', type: 'date' },
        { key: 'isSample', he: 'נתון דוגמה', type: 'bool' }
      ]
    },
    settings: {
      sheet: 'Settings', title: 'הגדרות',
      fields: [
        { key: 'key', he: 'מפתח', type: 'text' },
        { key: 'label', he: 'תיאור', type: 'text' },
        { key: 'value', he: 'ערך (JSON)', type: 'json' }
      ]
    }
  };

  // גיליונות מערכת — ניהול משק הבית, החברים וההרשאות (רק השרת כותב אליהם; הבעלים יכול לקרוא ולתקן ידנית)
  ENUMS.role = { owner: 'בעלים', manager: 'מנהל', member: 'חבר', viewer: 'צופה' };
  ENUMS.memberStatus = { active: 'פעיל', removed: 'הוסר', left: 'עזב' };
  ENUMS.requestStatus = { pending: 'ממתינה', approved: 'אושרה', rejected: 'נדחתה', cancelled: 'בוטלה' };
  var SYSTEM_SHEETS = {
    households: {
      sheet: 'Household', title: 'משק הבית',
      fields: [
        { key: 'name', he: 'שם משק הבית', type: 'text' },
        { key: 'householdId', he: 'מזהה משק בית', type: 'text' },
        { key: 'joinCode', he: 'קוד בקשת הצטרפות', type: 'text' },
        { key: 'createdAt', he: 'נוצר', type: 'datetime' },
        { key: 'createdBy', he: 'נוצר ע״י', type: 'text' },
        { key: 'deleted', he: 'נמחק', type: 'bool' },
        { key: 'deletedAt', he: 'נמחק בתאריך', type: 'datetime' },
        { key: 'deletedBy', he: 'נמחק ע״י', type: 'text' },
        { key: 'id', he: 'מזהה שורה', type: 'text' }
      ]
    },
    members: {
      sheet: 'Users', title: 'משתמשים והרשאות',
      fields: [
        { key: 'name', he: 'שם', type: 'text' },
        { key: 'email', he: 'מייל Google', type: 'text' },
        { key: 'role', he: 'תפקיד', type: 'enum', enumName: 'role' },
        { key: 'status', he: 'מצב', type: 'enum', enumName: 'memberStatus' },
        { key: 'invitedBy', he: 'הוזמן ע״י', type: 'text' },
        { key: 'approvedBy', he: 'אושר ע״י', type: 'text' },
        { key: 'joinedAt', he: 'הצטרף', type: 'datetime' },
        { key: 'removedAt', he: 'הוסר', type: 'datetime' },
        { key: 'removedBy', he: 'הוסר ע״י', type: 'text' },
        { key: 'updatedAt', he: 'עודכן', type: 'datetime' },
        { key: 'id', he: 'מזהה', type: 'text' }
      ]
    },
    invites: {
      sheet: 'Invites', title: 'הזמנות',
      fields: [
        { key: 'email', he: 'מייל מוזמן', type: 'text' },
        { key: 'role', he: 'תפקיד', type: 'enum', enumName: 'role' },
        { key: 'createdBy', he: 'הוזמן ע״י', type: 'text' },
        { key: 'createdByName', he: 'שם המזמין', type: 'text' },
        { key: 'createdAt', he: 'נוצרה', type: 'datetime' },
        { key: 'expiresAt', he: 'בתוקף עד', type: 'datetime' },
        { key: 'usedAt', he: 'נוצלה', type: 'datetime' },
        { key: 'usedBy', he: 'נוצלה ע״י', type: 'text' },
        { key: 'revoked', he: 'בוטלה', type: 'bool' },
        { key: 'tokenHash', he: 'טביעת קוד ההזמנה (SHA-256)', type: 'text' },
        { key: 'id', he: 'מזהה', type: 'text' }
      ]
    },
    requests: {
      sheet: 'JoinRequests', title: 'בקשות הצטרפות',
      fields: [
        { key: 'name', he: 'שם', type: 'text' },
        { key: 'email', he: 'מייל', type: 'text' },
        { key: 'message', he: 'הודעה', type: 'text' },
        { key: 'status', he: 'מצב', type: 'enum', enumName: 'requestStatus' },
        { key: 'createdAt', he: 'נשלחה', type: 'datetime' },
        { key: 'decidedBy', he: 'טופלה ע״י', type: 'text' },
        { key: 'decidedAt', he: 'טופלה', type: 'datetime' },
        { key: 'id', he: 'מזהה', type: 'text' }
      ]
    },
    audit: {
      sheet: 'Audit_Log', title: 'יומן ביקורת',
      fields: [
        { key: 'time', he: 'זמן', type: 'datetime' },
        { key: 'user', he: 'משתמש', type: 'text' },
        { key: 'deviceId', he: 'מכשיר', type: 'text' },
        { key: 'action', he: 'פעולה', type: 'text' },
        { key: 'entity', he: 'ישות', type: 'text' },
        { key: 'recordId', he: 'מזהה רשומה', type: 'text' },
        { key: 'opId', he: 'מזהה פעולה', type: 'text' },
        { key: 'version', he: 'גרסה', type: 'number' },
        { key: 'details', he: 'פרטים', type: 'text' }
      ]
    }
  };

  // פורמט מזהים בטוח: אותיות לטיניות, ספרות, מקף וקו תחתון בלבד (UUID עומד בזה). שום מזהה אחר לא נשמר ולא מוצג.
  var ID_RX = /^[A-Za-z0-9_-]{8,64}$/;
  var SETTING_KEY_RX = /^[A-Za-z][A-Za-z0-9_]{1,40}$/;
  var REF_FIELDS = ['accountId', 'toAccountId', 'categoryId', 'linkedId', 'recurringId'];
  // מפתחות ההגדרות המותרים (חייב להתאים ל-CALC.DEFAULT_SETTINGS — יש בדיקה אוטומטית)
  var SETTINGS_KEYS = ['annualInterestRate', 'monthlyBankFees', 'goalMode', 'goalDate', 'goalSurplus', 'goalStartDate', 'goalStartDebt', 'savingsTarget',
    'weeklyFlexBudget', 'weeklyRollover', 'impactThreshold', 'largeChargeThreshold', 'largeChargeDays', 'noEntryDays', 'nearLimitPct', 'dupWindowMinutes',
    'statsMonths', 'excludedMonths', 'bigOneOffThreshold', 'people', 'shortcuts', 'priceChangePct', 'budgetMonthStartDay', 'safeMethod', 'safePeriod',
    'partnerAlertThreshold', 'budgetWarnPct', 'overdueLookbackMonths', 'fixedReviewed', 'irregularMode', 'irregularAmount', 'irregularDay', 'irregularLabel', 'importVerifiedAt'];
  var SETTING_MAX_JSON = 4096;
  function isId(s) { return typeof s === 'string' && ID_RX.test(s); }

  function allFields(entity) {
    var e = ENTITIES[entity] || SYSTEM_SHEETS[entity];
    if (!e) throw new Error('Unknown entity ' + entity);
    return SYSTEM_SHEETS[entity] ? e.fields : e.fields.concat(META);
  }

  /** שדות שנשמרים ברשומה (ללא עמודות תצוגה) */
  function dataKeys(entity) {
    return allFields(entity).filter(function (f) { return f.type !== 'display'; }).map(function (f) { return f.key; });
  }

  /** משווה תוכן של שתי רשומות בלי שדות מטא */
  function sameContent(a, b, entity) {
    var keys = ENTITIES[entity].fields.filter(function (f) { return f.type !== 'display'; }).map(function (f) { return f.key; });
    keys.push('deleted');
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (JSON.stringify(norm(a[k])) !== JSON.stringify(norm(b[k]))) return false;
    }
    return true;
  }
  function norm(v) {
    if (v === undefined || v === null || v === '') return null;
    if (Array.isArray(v) && v.length === 0) return null;
    return v;
  }

  return {
    SCHEMA_VERSION: SCHEMA_VERSION,
    APP_VERSION: APP_VERSION, API_VERSION: API_VERSION, MIN_CLIENT_API: MIN_CLIENT_API, MIN_SERVER_API: MIN_SERVER_API,
    serverInfo: serverInfo, clientVersionProblem: clientVersionProblem, serverVersionProblem: serverVersionProblem,
    ENUMS: ENUMS,
    META: META,
    ENTITIES: ENTITIES,
    SYSTEM_SHEETS: SYSTEM_SHEETS,
    ENTITY_NAMES: Object.keys(ENTITIES),
    ID_RX: ID_RX, SETTING_KEY_RX: SETTING_KEY_RX, REF_FIELDS: REF_FIELDS, isId: isId, SETTINGS_KEYS: SETTINGS_KEYS, SETTING_MAX_JSON: SETTING_MAX_JSON,
    allFields: allFields,
    dataKeys: dataKeys,
    sameContent: sameContent
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SCHEMA;
