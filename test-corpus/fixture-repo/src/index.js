const used = require("./used");

async function loadPlugin(name) {
  // computed dynamic import: cannot be statically resolved to one file,
  // but plausibly targets anything under src/plugins/
  return import(`./plugins/${name}`);
}

module.exports = { used, loadPlugin };
