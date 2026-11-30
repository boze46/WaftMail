# 仓库设置与桌面发版

## GitHub 的一次性设置

- 首次代码合入 `main` 后，在 **Actions** 确认 CI 的 `verify` 已成功运行。它汇总 macOS、Windows 和 Linux 的原生检查。在 **Settings → Rules → Rulesets** 为默认分支启用「合并必须通过 PR」「禁止强推和删除」与必过状态检查 `verify`。有独立审阅人时再设置最低审批人数。
- 在 **Settings → Environments** 创建 `macos-release`、`windows-release` 和 `linux-release`，允许 `main` 和发布标签 `v*`。签名凭据只放在对应发布环境。公开 PR 的 CI 使用只读仓库权限。
- 在 **Settings → Advanced Security** 启用 **Private vulnerability reporting**，使 [安全政策](../SECURITY.zh-CN.md) 中的私密报告入口可用。

## 签名与登录配置

macOS 使用开发者团队的 **Developer ID Application** 证书，并导出包含私钥的 `.p12`。签名和公证凭据放入 `macos-release` 环境的 secrets。证书导出和公证账户配置见 [Tauri macOS 签名文档](https://v2.tauri.app/distribute/sign/macos/)。

| 环境 secret | 内容 |
| --- | --- |
| `APPLE_CERTIFICATE` | Developer ID Application 证书和私钥导出的 `.p12`，以 Base64 编码 |
| `APPLE_CERTIFICATE_PASSWORD` | 导出 `.p12` 时设置的密码 |
| `APPLE_SIGNING_IDENTITY` | 证书在钥匙串中的签名身份名称 |
| `APPLE_ID` | 公证使用的 Apple 账户 |
| `APPLE_PASSWORD` | 该账户的 App 专用密码 |
| `APPLE_TEAM_ID` | Apple Developer Team ID |

Windows 当前生成未签名的 x64 NSIS 安装包，发布说明会注明这一状态。发布前在 Windows 用 `Get-AuthenticodeSignature -LiteralPath .\Waft_0.1.0_x64-setup.exe` 核对状态。将来接入签名服务时，按 [Tauri Windows 签名文档](https://v2.tauri.app/distribute/sign/windows/) 为应用和安装包配置 Authenticode，验证两者的签名后再更新发布说明。

如需为官方包预设 Gmail 或 Outlook 登录，在各发布环境的 **Variables** 中配置 `WAFT_GMAIL_CLIENT_ID` 和 `WAFT_OUTLOOK_CLIENT_ID`。它们是桌面 OAuth 应用的公开 Client ID，在构建时读取。保留空值时，用户可以在高级设置填写自己的 Client ID。

## 自动发布

1. 同步更新 `package.json`、`src-tauri/tauri.conf.json` 和 `src-tauri/Cargo.toml` 的版本。如有版本改动，让 Cargo 更新 `src-tauri/Cargo.lock` 中的项目版本，再提交相应变更。
2. 按[版本更新说明模板](releases/README.md)添加与标签同名的 Markdown 文件。工作流在打包前核对中英文更新列表，并用该文件和下载说明生成 Release 正文。补发草稿时也以这份正文为准。
3. 确认要发布的提交已在 `main` 上通过推送触发的 `CI / verify`。在 Actions 中从 `main` 运行 **Desktop release**，工作流在发布时创建对应标签。也可以为该提交推送匹配版本的标签，例如 `v0.1.0`。
4. **Desktop release** 校验标签和 CI 后并行构建三个平台。macOS 对最终 DMG 做公证、附票据并运行 Gatekeeper 校验。Windows 验证 NSIS 安装、启动和卸载。Linux 验证 DEB 安装、卸载及两个格式在虚拟显示器中的启动。工作流把四个安装包、`SHA256SUMS.txt` 和 `LICENSE` 上传到同一版本，核对附件后自动公开。
5. 下载安装包，对比 SHA-256。macOS 可以运行 `shasum -a 256 -c SHA256SUMS.txt`，Windows 可以用 `Get-FileHash -Algorithm SHA256 -LiteralPath .\Waft_0.1.0_x64-setup.exe`。按 [发布候选验收](testing.md#发布候选验收) 复核真实桌面和测试邮箱场景。

各工作流上传到 Actions 的临时产物在上传后保留 1 天。正式安装包从 GitHub Releases 下载。

构建或签名失败时，查看对应平台日志。基础设施故障可以重跑原任务，代码修复需要通过新的 CI 并按版本管理发布。补传发布附件时，可在各平台的临时产物到期前通过 `resume_run` 复用已验证的安装包，产物到期后需重新打包。工作流可以补齐自身留下的草稿。

公开版本的文案勘误可直接编辑 Release 正文。同步更新仓库内的对应版本说明，保留该版本原有的标签、安装包、签名和校验值。涉及应用或安装包内容的修订使用新标签。
