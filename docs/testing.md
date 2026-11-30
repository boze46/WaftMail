# WaftMail 测试要求

## 合并检查

GitHub 的 `verify` 汇总 Apple 芯片 Mac、Windows x64 和 Linux x64 的检查。各平台按锁文件安装依赖、构建前端并运行 Rust 测试。macOS 会挂载 DMG 检查应用、Applications 链接和品牌布局。Windows 会测试原生凭据存取与 NSIS 安装、启动和卸载。Linux 在隔离的 D-Bus 会话中验证 Secret Service 凭据读写。成功的 Windows 测试包可在对应 Actions 运行的 Artifacts 下载。

本机常用检查从仓库根目录运行。首次准备环境见 [README](../README.zh-CN.md)。

```sh
pnpm install --frozen-lockfile
pnpm test:i18n
pnpm build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

## 按改动范围验收

| 触及的功能 | 必须测试的场景 |
| --- | --- |
| 界面或快捷键 | 从实际入口走一遍新增和修改后的操作。核对默认窗口和最窄支持尺寸下的可达性。改到颜色或焦点时检查相关主题和键盘导航。跨平台快捷键分别用 macOS 的 Command 和 Windows、Linux 的 Ctrl 验证。 |
| 界面语言 | 运行 `pnpm test:i18n` 检查语言包和占位符。断网切换全部语言并重启，核对设置、列表、阅读、写信和添加邮箱在默认及最小窗口下的布局。 |
| 账号、OAuth 或密钥 | 验证正确与错误凭据、保存后重启、过期刷新、重新授权及删除。Windows 核对较长的 OAuth 数据能保存、更换和读取。使用隔离账号，核对数据库与日志中的凭据脱敏。 |
| 邮箱同步、查找或文件夹 | 验证首次同步、增量、重复运行和重启后恢复。覆盖服务端删除、移动、断线重试，以及多个账号间的隔离。涉及搜索时核对结果顺序和文件夹范围。 |
| 写信、回复、转发或附件 | 核对实际发件账号、最终收件人、抄送与密送、转发附件字节和草稿恢复。验证取消、发送失败、结果未知和重试，检查重复发信。默认使用测试夹具。真实收发使用已授权的测试账号和测试收件人。 |
| 邮件内容或链接安全 | 验证高风险内容被正确限制，普通邮件还能显示。测试外部图片、附件、被拦截地址和对应的用户提示。使用合成邮件与本地测试夹具。 |
| SQLite、索引或数据迁移 | 验证空库安装和旧版样本升级。核对邮件、草稿、附件索引和账号关联。测试失败中断后再次启动，确认原数据及可恢复路径。 |
| 打包、版本或发版工作流 | 验证标签、版本、必过 CI、平台产物和校验文件。执行下面的发布候选验收。 |

只涉及文档或模板时，验收受影响的命令示例、链接与配置格式。真正修改行为时，增加能复现该回归的测试，或在已有测试中补上对应场景。

## Windows 安装包测试

在干净的 Windows x64 测试用户中运行。PowerShell 脚本使用临时安装目录，并检查该用户生成的应用数据库和主窗口。

```powershell
pnpm tauri build --debug --target x86_64-pc-windows-msvc --bundles nsis --ci --no-sign -- --locked
pwsh -NoProfile -File .github/scripts/smoke-windows-installer.ps1 -BundleDirectory src-tauri/target/x86_64-pc-windows-msvc/debug/bundle/nsis
```

在交互式测试中，检查语言下拉菜单列出应用支持的六种语言。分别选择简体中文和 English，确认欢迎页、路径页、完成页的文案、品牌图和控件显示完整。

## 发布候选验收

1. 确认标签指向的提交在三个平台的 CI 都通过。下载安装包，并按 [发版流程](releasing.md) 比较 SHA-256。
2. Apple 芯片 Mac 打开正式 DMG，检查品牌背景、双语提示和拖拽位置，完成安装和首次启动，并核对签名、公证票据和应用版本。Windows 11 x64 验证 NSIS 交互安装、启动和卸载。Linux 验证 DEB 安装和卸载，以及 AppImage 启动。
3. 有已发布上一版时，用其创建测试邮箱、草稿和缓存后覆盖安装，核对数据与凭据仍可使用。首发验证空库情形。只使用独立测试用户和测试数据。
4. 若官方包预设 Gmail 或 Outlook OAuth，用对应的测试账号验证首次登录、重启、同步和重新授权。用测试邮箱验证账号、收件人、附件和投递结果。记录使用的平台、版本及未覆盖的场景。
5. 在发布说明或验收记录里写出实际结果。分别记录原生 CI、桌面交互和真实邮箱收发。
