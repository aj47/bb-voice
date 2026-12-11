// google-services.json is gitignored (see .gitignore), so builds without it,
// such as CI, skip Firebase. Those APKs work but can't receive push.
const { existsSync } = require('fs');
const { join } = require('path');

module.exports = ({ config }) => {
  if (!existsSync(join(__dirname, config.android.googleServicesFile ?? ''))) {
    delete config.android.googleServicesFile;
  }
  return config;
};
