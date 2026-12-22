# Chrome Versions

> **Stag-Org fork** of [ulixee/chrome-versions](https://github.com/ulixee/chrome-versions), which stopped at Chrome 148. Differences from Ulixee:
>
> - Releases are built from Chrome 159 up (`MIN_MAJOR_VERSION`); Ulixee's `versions.json` history is kept but not synced.
> - **Older Chromes are copies of Ulixee's builds.** Google no longer serves installers for old Chrome, so the manual "Mirror Ulixee Releases" workflow (`mirror-ulixee-releases.yml`) copies the release assets of the versions it's given from `ulixee/chrome-versions` into the Chrome builds registry and publishes their majors (`ONLY_MAJORS`). So far that's `@stag-org/chrome-135-0` (135.0.7049.115; Linux 135.0.7049.114) and `@stag-org/chrome-130-0` (130.0.6723.117; Linux 130.0.6723.116), which Hero's weekly older-Chrome tests install. Hero uses no `@ulixee/chrome-*` package any more. A newly published package also needs Stag-Org/hero added under its "Manage Actions access" before Hero's workflows can install it.
> - Packages are `@stag-org/chrome-app` and `@stag-org/chrome-<major>-0`, published to GitHub Packages.
> - **Republishing a major.** A package version is `<minor>.<patch>.<n>`, where `n` is the major's entry in `package-patches.json`, or the template's last version part. Raise a major's entry, then run "Sync Version Releases" with that major as its oldest, to publish its packages again with what `scripts/npmPublish.ts` now writes. Chrome 158's packages were published before its arm64 Linux builds were stored, so they are republished as `8127.<patch>.1` with a `linux_arm64` version.
> - **This code is public; the Chrome builds are not.** Builds are modified Google Chrome, kept in a private container registry in Stag-Org's GitHub Packages, `ghcr.io/stag-org/chrome-builds`, one tag `<version>-<os>` per build. No Docker is involved: `@stag-org/chrome-app` (1.3.0 and later) downloads the tarball over HTTPS and checks its sha256. It uses the first of `CHROME_VERSIONS_TOKEN`, `GITHUB_PACKAGES_TOKEN`, `GITHUB_TOKEN`, `GH_TOKEN`, `NODE_AUTH_TOKEN` or the `//npm.pkg.github.com/:_authToken` line of an `.npmrc`; it needs a classic token with `read:packages`. `CHROME_BUILDS_SOURCE=registry` or `releases` picks one source, and `CHROME_BUILDS_IMAGE` changes the registry repository. Builds up to December 2026 are also release assets of the archived private repository `Stag-Org/chrome-versions-private`, which chrome-app (1.3.1 and later) falls back to if the registry fails; `CHROME_VERSIONS_REPO` changes it.
> - **Download folder.** From `@stag-org/chrome-app` 1.4.0, Chrome builds go to `stag-org/chrome` in the user's cache folder (`~/Library/Caches/stag-org/chrome` on macOS, `$XDG_CACHE_HOME` or `~/.cache/stag-org/chrome` on Linux, `%LOCALAPPDATA%\stag-org\chrome` on Windows). Earlier versions used `ulixee/chrome` there. A Chrome version already installed in the old folder is used from it and not downloaded again; versions installed later go to the new folder, and the old folder can be deleted when nothing uses it. `BROWSERS_DIR` replaces both.
> - `CHROME_VERSIONS_REPO` (`owner/repo`) or `CHROME_VERSIONS_DOWNLOAD_URL` (a mirror holding `<version>/chrome_<version>_<os>.tar.gz`) change where Chrome is downloaded from.
> - **Uploads** (`scripts/BuildStore.ts`) go to the registry; the repository variable `BUILD_STORE` can also say `both` or `releases`, which are for the private repository only. Workflows that upload run in the `chrome-builds` environment (branch `main` only), which holds `CHROME_BUILDS_TOKEN`, a classic token with `write:packages`; it also publishes the `@stag-org` npm packages. Each run first checks that the builds package is private or internal (`scripts/checkRegistryVisibility.ts`).
>   - Because this repository is public: no workflow may run on `pull_request` or `pull_request_target`, Chrome files are never uploaded as workflow artifacts or cached, and fork pull requests' workflows need a maintainer's approval.
> - Apple silicon builds are signed ad hoc instead of with Ulixee's Developer ID; Hero re-signs Chrome before launch anyway.
> - `cron.yml` starts `sync-versions.yml` itself after recording a new version, so no PAT secret is needed.
>
> Install with an `.npmrc` like:
>
> ```
> @stag-org:registry=https://npm.pkg.github.com
> //npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
> ```
>
> then `npm install @stag-org/chrome-158-0` (or `chrome-159-0`, `chrome-135-0`, `chrome-130-0`).

This project maintains versions of Google Chrome that can be run side-by-side and will preserve their original version (ie, no auto-updating).

## Releases

Each Chrome version has an associated Github release. The assets attached to each release are the pre-configured installs for each operating system.

You can also see the `versions.json` file in the root of the project for a list of all versions and the original source urls.

## Windows

We've included win32 and win64 files for the corresponding operating system architecture. These files are converted "offline installers" that have moved the `chrome.exe` file into the version folder (ie, `86.0.4240.111`). This approach is based on this [Stack Overflow answer](https://stackoverflow.com/a/10917231).

To run chrome, you'll want to launch it as follows (Modify your path as needed!).

```
"C:\Chromes\86.0.4240.111\chrome.exe" --user-data-dir="<dir>" --chrome-version="86.0.4240.111"
```

NOTE: you have to keep a containing "chrome-version" folder with starting and ending numbers (ie, `/86.0.4240.111/`), although they don't need to be an exact match for the true Chrome revision.

## Mac

Mac distributions have had auto-updating removed. You should be able to copy the included `Google Chrome.app` files to directories on your computer.

Updates have been removed by:

- Updating `Contents/Info.plist` to a `localhost` url
- Removing the code-signing signature from the binary so that Mac will be able to open the files.

### Linux

Linux distributions have had desktop and auto-updating removed. The top level folder is the version of Chrome.

#### Install Dependencies

Inside each tar.gz, an "install-dependencies.deb" has been included. It's a debian installer that installs all the dependencies for the given version of chrome.

Run: `apt -y install <path>/install-dependencies.deb`

Chown: You may need to run `chown _apt {path to chrome}/install-dependencies.deb` to be able to run apt install.

NOTE: Dependencies should be automatically resolved by apt. If this proves not to be the case, please share your experience!

On Fedora-family systems (Fedora, RHEL, Amazon Linux 2023), `@stag-org/chrome-app` instead writes `/tmp/dnf-install-chrome-dependencies.sh`, which installs the missing libraries with dnf by the names `ldd` reports.

#### ARM64

From Chrome 156, each release also has a `chrome_<version>_linux_arm64.tar.gz`, repackaged from Google's arm64 `.deb` (`linux_arm64` in `versions.json`). `@stag-org/chrome-app` 1.2.0 and up picks it on arm64 Linux. Google has no arm64 Linux Chrome before 156, so older majors are x86 only.

### Linux Side-by-Side Debian Installers

Linux also includes Debian and Ubuntu ".deb" files that can be installed with `apt -y install <path>`. Installers have had cron, user/desktop settings and apt updating removed. Each installer has also been modified to install at /opt/google/chrome/{version}/.

The debian package is also renamed to google-chrome-{version}, allowing you to install many side-by-side.

Chown: You may need to run `chown _apt {path to installer.deb}` to be able to run apt install.

## Updating Versions

This repository is checking for new Chrome versions from the Google update service daily at 10am. Those new versions are recorded in the versions.json file. NOTE: files are not downloaded until a new release or push is made against the repository.

Anytime an update is pushed to this repository, Github Actions will update any missing release assets. If you wish to regenerate a version, simply delete the release (or asset) and it will be re-created.
