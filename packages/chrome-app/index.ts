import * as Os from 'os';
import * as FsSync from 'fs';
import * as Path from 'path';
import { DependencyInstaller } from './lib/DependencyInstaller';
import { installChrome } from './lib/installChrome';

const windowsLocalAppData = process.env.LOCALAPPDATA || Path.join(Os.homedir(), 'AppData', 'Local');

type IPlatformName = 'linux' | 'linux_arm64' | 'mac' | 'mac_arm64' | 'win32' | 'win64';

export default class ChromeApp {
  public static aptScriptPath = `/tmp/apt-install-chrome-dependencies.sh`;
  public static dnfScriptPath = `/tmp/dnf-install-chrome-dependencies.sh`;

  private static relativeChromeExecutablePathsByOs = {
    mac_arm64: Path.join('Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
    mac: Path.join('Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
    linux: 'chrome',
    linux_arm64: 'chrome',
    win32: 'chrome.exe',
    win64: 'chrome.exe',
  };

  public static cacheDirectoryByPlatform = {
    linux: process.env.XDG_CACHE_HOME || Path.join(Os.homedir(), '.cache'),
    linux_arm64: process.env.XDG_CACHE_HOME || Path.join(Os.homedir(), '.cache'),
    mac: Path.join(Os.homedir(), 'Library', 'Caches'),
    mac_arm64: Path.join(Os.homedir(), 'Library', 'Caches'),
    win32: windowsLocalAppData,
    win64: windowsLocalAppData,
  };

  public get cacheDir(): string {
    return ChromeApp.cacheDirectoryByPlatform[this.osPlatformName];
  }

  /** Where Chrome builds are downloaded, inside the cache directory, unless BROWSERS_DIR is set. */
  public static browsersDirName = Path.join('stag-org', 'chrome');
  /**
   * The download folder before 1.4.0. A version already installed there is used from there, so that upgrading
   * doesn't download it again. New versions always go to browsersDirName.
   */
  public static legacyBrowsersDirName = Path.join('ulixee', 'chrome');

  /**
   * The folder that holds this version: BROWSERS_DIR if set, otherwise browsersDirName in the cache directory, or
   * legacyBrowsersDirName when this version is installed only there.
   */
  public get browsersDir(): string {
    if (process.env.BROWSERS_DIR !== undefined) return process.env.BROWSERS_DIR;
    const browsersDir = Path.join(this.cacheDir, ChromeApp.browsersDirName);
    const legacyBrowsersDir = Path.join(this.cacheDir, ChromeApp.legacyBrowsersDirName);
    if (!this.isInstalledIn(browsersDir) && this.isInstalledIn(legacyBrowsersDir)) {
      return legacyBrowsersDir;
    }
    return browsersDir;
  }

  public get versionDir(): string {
    return Path.join(this.browsersDir, this.fullVersion);
  }

  public get workingDir(): string {
    let cwd = this.browsersDir;
    // mac needs to be extracted directly into version directory
    if (this.osPlatformName === 'mac' || this.osPlatformName === 'mac_arm64') {
      cwd = Path.join(cwd, this.fullVersion);
    }
    return cwd;
  }

  public readonly osPlatformName: IPlatformName;
  public readonly fullVersion: string;
  public readonly executablePath: string;
  public readonly executablePathEnvVar: string;
  // if the fullVersion was OS-specific, we need to symlink to the actual full version path
  public readonly symlinkVersionDir?: string;

  public get isInstalled(): boolean {
    return FsSync.existsSync(this.executablePath);
  }

  public get launchArgs(): string[] {
    if (this.isWindows()) {
      return [`--chrome-version=${this.fullVersion}`];
    }
    return [];
  }

  constructor(
    fullVersion: string,
    options?: {
      executablePathEnvVar?: string;
      osPlatformName?: ChromeApp['osPlatformName'];
      fullVersionOverridesByOs?: Partial<Record<IPlatformName, string>>;
    },
  ) {
    this.fullVersion = fullVersion;
    this.osPlatformName = options?.osPlatformName ?? ChromeApp.getOsPlatformName();

    if (!this.osPlatformName) throw new Error('This operating system is not supported');

    let overriddenFullVersion: string;
    if (options?.fullVersionOverridesByOs && options.fullVersionOverridesByOs[this.osPlatformName]) {
      overriddenFullVersion = fullVersion;
      this.fullVersion = options.fullVersionOverridesByOs[this.osPlatformName];
    }

    const relativePath = ChromeApp.relativeChromeExecutablePathsByOs[this.osPlatformName];

    this.executablePathEnvVar =
      options?.executablePathEnvVar ?? `CHROME_${fullVersion.split('.').shift()}_BIN`;

    const envVar = process.env[this.executablePathEnvVar];
    this.executablePath = envVar ?? Path.join(this.versionDir, relativePath);
    if (overriddenFullVersion && !envVar) {
      this.symlinkVersionDir = Path.join(this.browsersDir, overriddenFullVersion);
    }
  }

  public async validateHostRequirements(): Promise<void> {
    const dependencyInstaller = new DependencyInstaller(
      this,
      ChromeApp.aptScriptPath,
      ChromeApp.dnfScriptPath,
    );
    await dependencyInstaller.validate();
  }

  public async install(): Promise<void> {
    return installChrome(this);
  }

  private isInstalledIn(browsersDir: string): boolean {
    const relativePath = ChromeApp.relativeChromeExecutablePathsByOs[this.osPlatformName];
    return FsSync.existsSync(Path.join(browsersDir, this.fullVersion, relativePath));
  }

  public isLinux(): boolean {
    return this.osPlatformName === 'linux' || this.osPlatformName === 'linux_arm64';
  }

  private isWindows(): boolean {
    return this.osPlatformName === 'win32' || this.osPlatformName === 'win64';
  }

  public static getOsPlatformName(): ChromeApp['osPlatformName'] {
    const osPlatformName = Os.platform();
    if (osPlatformName === 'darwin') {
      if (Os.arch() === 'arm64') return 'mac_arm64';
      return 'mac';
    }
    if (osPlatformName === 'linux') {
      // Google has published arm64 Linux Chrome since Chrome 156.
      if (Os.arch() === 'arm64') return 'linux_arm64';
      return 'linux';
    }
    if (osPlatformName === 'win32') {
      if (Os.arch() === 'x64') return 'win64';
      return 'win32';
    }
  }
}
