# Publish a version

[简体中文](release.zh-CN.md)

For maintainers. Before publishing, switch these on in the settings of the repository: Private vulnerability reporting, Dependabot security updates, Secret scanning and push protection, and the protection rules for main.

1. Change `version` in `package.json` and `apps/desktop/package.json` to the new version, for example `1.0.1`. Both must be the same as the tag, or the release stops.
2. If pages changed, run `pnpm screenshots` and look at every picture.
3. Write in `.github/release-notes.md` what changed in this version.
4. Run the `Update rehearsal` workflow once by hand, with the published version as `old`. It updates an invented ledger and goes back. Read its `report.md`: what is different after going back belongs in the release notes.
5. Merge into main and wait until CI passes. If the desktop app changed, first run the `Desktop` workflow once by hand. For the Mac part, tick `mac`. It also updates the app from the published version in `old` and goes back. In a private repository, macOS minutes count ten times.
6. Create the tag and push it:

   ```sh
   git tag v1.0.1
   git push origin v1.0.1
   ```

7. `release.yml` tests, builds the installers, pushes the image and creates a **draft**. A version with a suffix (such as `v1.1.0-rc.1`) does not update `latest`.
8. Download the installers of the draft, check them with `SHA256SUMS`, and install one on a Mac and one on Windows. Then start the image once and update an old database with it.
9. Publish the draft on GitHub.

The image is already pushed before the draft exists, and `latest` can be downloaded from that moment. If you want to try it first, publish an `-rc.1` version first.

After the first push, the image is private by default. Change `home-ledger` to public under Packages on GitHub, or other people cannot download it.

If the tag is wrong or the build fails, delete the draft and the tag, fix the problem and start again with a **new version number**. Never let one version number stand for two different contents.

## Export from a private repository

`scripts/export-public.sh` writes the files of one commit into an empty folder, as one new commit without history and with a neutral author name. It pushes nothing.

```sh
PRIVATE_WORDS=~/private-words.txt scripts/export-public.sh HEAD /tmp/home-ledger-public
```

`private-words.txt` has one word per line that must not become public, such as names, addresses, host names and shops you often visit. Lines that start with `#` are comments. It must be outside of the repository. The script also looks for keys, mail addresses, addresses of private networks, user folders, bank card numbers, identity card numbers and mobile numbers. If it finds any of them, it stops and creates no commit.

It cannot read the text in pictures. Look through the screenshots yourself.
