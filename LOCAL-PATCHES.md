# WaftMail 个人分支（含本地补丁）

上游：[peng2132/WaftMail](https://github.com/peng2132/WaftMail)。这里只维护两个与内网邮箱相关的补丁，其余跟上游同步。

## 分支

| 分支 | 内容 | 谁来写 |
|---|---|---|
| `main` | 上游 `main` 的纯镜像 | `sync upstream` 工作流，只做 fast-forward |
| `patched` | `main` + 下面两个 `local:` 提交 | 上游同步时自动 rebase 到最新 `main` 上 |

两个补丁保持为独立提交，永远在 `patched` 顶端，所以上游更新时 rebase 只会重放这两条。

## 两个补丁

1. **`local: Linux 邮件 TLS 改用系统证书库`**
   上游在非 Windows 平台把根证书写死成 `webpki-roots`（`src-tauri/src/mail/tls.rs`），自签 CA 永远验不过，报 `invalid peer certificate: UnknownIssuer`。补丁让 Linux 分支改用 `rustls-platform-verifier` 读系统 CA 库，并给 `lettre`（SMTP）打开同一 feature。macOS 行为不变。
   配套：本地自签 CA 已装进 `/etc/ca-certificates/trust-source/anchors/boze-inner-mail-ca.crt`。

2. **`local: 域名不是 DNS 名时登录名取本地部分`**
   内网 CMailServer 只认裸账号：`USER zhaorundong` 能过，`USER zhaorundong@bwave` 回 `-ERR the password incorrect`。补丁在 `src-tauri/src/mail/mod.rs` 加 `login_name()`，域名不含点时取 `@` 前面的部分，POP3 / IMAP / SMTP 认证统一走它，发信信封地址不变。

## 自动化

- `Sync upstream`：每天 05:00（北京时间）把 `main` 快进到上游，再把 `patched` rebase 上去并 force-push；冲突时作业失败并自动开 issue。
- `Build AppImage`：`patched` 有推送就构建，产物挂到 `v<版本>` Release。

装包：

```bash
cd ~/Applications
gh release download --repo boze46/WaftMail --pattern '*amd64.AppImage' --clobber
chmod +x Waft_*_amd64.AppImage && cachyos-pi Waft_*_amd64.AppImage
```

## 本地构建（不走 CI 时）

```bash
pnpm install --frozen-lockfile
AWS_LC_SYS_USE_SYSTEM=0 CARGO_PROFILE_RELEASE_LTO=off pnpm tauri build --no-bundle
```

两个环境变量是本机特有：Arch 装了 `libcrypto-awslc`，`aws-lc-sys` 会误用 `/usr/lib/aws-lc` 导致链接失败（`AWS_LC_SYS_USE_SYSTEM=0` 强制源码构建）；`lto=fat` 与 aws-lc 也会链不过（关掉 LTO）。
