// Per-request context (used by the admin live preview: a private DB copy + unsaved setting values).
const { AsyncLocalStorage } = require('async_hooks');
module.exports = new AsyncLocalStorage();
