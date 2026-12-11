const Chrome = require('./index');
const { installChrome } = require('@stag-org/chrome-app/lib/installChrome');

installChrome(new Chrome()).catch(() => null);
