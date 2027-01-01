# 发布一个版本

[English](release.md)

给维护者。发布前，仓库设置里要打开：Private vulnerability reporting、Dependabot security updates、Secret scanning 和 push protection，以及 main 的保护规则。

1. 把 `package.json` 和 `apps/desktop/package.json` 的 `version` 改成新版本，例如 `1.0.1`。两处与标签必须相同，不然发布会停止。
2. 页面有变化时执行 `pnpm screenshots`，并查看每张图。
3. 在 `.github/release-notes.md` 写下这个版本改了什么。
4. 手动运行一次 `Update rehearsal` 工作流，`old` 填已经发布的版本。它会更新一个虚构的账本，再退回去。看它的 `report.md`：退回后有什么不同，要写进发布说明。
5. 合并到 main，等 CI 通过。改过桌面版时，先手动运行一次 `Desktop` 工作流。Mac 部分要勾选 `mac`。它也会从 `old` 填的已发布版本更新，再退回去。私有仓库里 macOS 的分钟数按十倍计算。
6. 打标签并推送：

   ```sh
   git tag v1.0.1
   git push origin v1.0.1
   ```

7. `release.yml` 会测试、生成安装包、推送镜像，并建立一个**草稿**。带后缀的版本（如 `v1.1.0-rc.1`）不会更新 `latest`。
8. 下载草稿里的安装包，用 `SHA256SUMS` 核对，在 Mac 和 Windows 上各装一次，再用镜像启动一次并更新一个旧的数据库。
9. 在 GitHub 上发布草稿。

镜像在草稿之前就已经推送，`latest` 从那时起可以下载。需要先试用时，先发布一个 `-rc.1` 版本。

第一次推送后，镜像默认是私有的。在 GitHub 的 Packages 里把 `home-ledger` 改为公开，不然别人不能下载。

标签错了或构建失败时，删除草稿和标签，修好后用**新的版本号**重来。不要让同一个版本号对应两份内容。

## 从私有仓库导出

`scripts/export-public.sh` 把一个提交的文件写进空文件夹，成为没有历史的一个新提交，作者是中性的名字。它不会推送任何东西。

```sh
PRIVATE_WORDS=~/private-words.txt scripts/export-public.sh HEAD /tmp/home-ledger-public
```

`private-words.txt` 每行一个不能公开的词，例如姓名、地址、主机名和常去的商店，`#` 开头的行是注释。它必须放在仓库外面。脚本还会查找 key、邮箱地址、内网地址、用户文件夹、银行卡号、身份证号和手机号，找到任何一项就停止，不建立提交。

它不能看懂图片里的文字，截图要自己看一遍。
