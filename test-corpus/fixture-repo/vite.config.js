// Not imported by anything, but is itself a framework-convention entry
// point, and it in turn pulls in src/config-referenced.js — which must
// therefore NOT be flagged as a confident deletion candidate.
const appConfig = require("./src/config-referenced");

module.exports = { define: { __APP_CONFIG__: appConfig } };
