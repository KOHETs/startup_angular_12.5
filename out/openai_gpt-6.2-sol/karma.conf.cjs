const { existsSync } = require('node:fs');

module.exports = config => {
  const useContainerLauncher = existsSync('/.dockerenv') || process.getuid?.() === 0;
  config.set({
    frameworks: ['jasmine'],
    plugins: ['karma-jasmine', 'karma-chrome-launcher', 'karma-coverage'].map(name => require(name)),
    browsers: [useContainerLauncher ? 'ContainerChromeHeadless' : 'ChromeHeadless'],
    customLaunchers: {
      ContainerChromeHeadless: { base: 'ChromeHeadless', flags: ['--no-sandbox'] },
    },
    reporters: ['progress', 'coverage'],
    coverageReporter: {
      dir: 'coverage',
      reporters: [{ type: 'text-summary' }, { type: 'html' }],
    },
    hostname: '127.0.0.1',
    listenAddress: '127.0.0.1',
    singleRun: true,
  });
};
