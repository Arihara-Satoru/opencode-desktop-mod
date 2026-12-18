<p align="center">
  <img src="docs/images/desktop-mod-mark.svg" width="64" height="64" alt="">
</p>

<h1 align="center">OpenCode Desktop Mod</h1>

<p align="center">
  为 <a href="https://opencode.ai/docs/#desktop">OpenCode Desktop</a> 增加会话时间轴、<code>/btw</code> 伴侣问答、用量仪表盘和输入增强。
</p>

<p align="center">
  <a href="https://github.com/Arihara-Satoru/opencode-desktop-mod/releases/latest"><img src="https://img.shields.io/github/v/release/Arihara-Satoru/opencode-desktop-mod?style=flat-square&amp;logo=github&amp;logoColor=white&amp;label=Download&amp;color=265b91" height="24" alt="下载最新版"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-18%2B-3e4957?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" height="24" alt="需要 Node.js 18 或更新版本"></a>
</p>

<p align="center">
  <a href="#快速安装">快速安装</a> · <a href="#主要功能">主要功能</a> · <a href="#界面截图">界面截图</a> · <a href="#兼容与排障">兼容与排障</a>
</p>

![会话时间轴与 /btw 伴侣面板](docs/images/btw-companion-chat.png)

## 快速安装

### OpenCode Desktop 2.6.3（Rune · Windows）

1. 下载或克隆本仓库，按 [Rune 构建说明](rune/README.md#Windows-源码构建)准备官方 2.6.3 源码并编译独立版。仓库中提供的是补丁和构建脚本，首次使用需要自行编译。
2. 双击 `rune/应用桌面端补丁.cmd` 启动 Mod。它使用独立的 EXE 和桌面配置，官方安装目录保持不变。
3. 想切回官方客户端时，双击 `rune/还原官方原版.cmd`。两个启动脚本都不会自动关闭已打开的窗口。

### Electron 版（已验证 2.4.3–2.4.5、2.5.1）

需要 OpenCode Desktop 和 [Node.js 18+](https://nodejs.org/)。无需运行 `npm install`。

1. 从 [Releases](https://github.com/Arihara-Satoru/opencode-desktop-mod/releases/latest) 的 **Assets** 下载 `opencode-desktop-mod-v*.zip`，完整解压。
2. **完全退出 OpenCode Desktop**，在解压目录运行 `node apply-mod.mjs`，或使用下表中位于根目录的脚本。
3. 安装成功后重新打开 OpenCode Desktop。

| 平台 | 安装 | 还原 |
| --- | --- | --- |
| Windows | 双击 `应用桌面端补丁.cmd` | 双击 `还原官方原版.cmd` |
| macOS / Linux | `bash apply-mod.sh` | `bash restore.sh` |

还原前同样要完全退出客户端。各平台都可运行 `node apply-mod.mjs --restore`，从官方备份还原并保留会话数据。

## 主要功能

| 功能 | 用法 |
| --- | --- |
| 会话时间轴 | 鼠标移入对话左缘的时间轴，自动补载更早的消息。每次提问对应一个刻度，点击可跳回提问；悬停后可从预览卡跳到回复标题。 |
| `/btw` 伴侣问答 | 按 `Alt+B` 打开右侧面板，用独立模型追问；选中文字后按 `Alt+Q` 引用到伴侣。 |
| 用量仪表盘 | 输入框底栏查看速度、Token、缓存和上下文；点卡片内的「仪表盘」看详情。额度仅支持 OpenCode Go 和 Console。 |
| 文件与网页链接 | 对话内的文件链接和已识别的行内文件路径单击在侧边栏打开；右键选「打开文件」调用系统应用。网页右键可用默认浏览器打开。[文件操作说明](docs/file-actions.md) |
| 侧栏与对话宽度 | 收件箱按目录分组（2.4.2+），旧版项目侧栏支持置顶。拖动对话边缘调宽，双击切换标准、宽屏或铺满。 |
| 语音与长文本 | 点麦克风录音转写，右键配置小米 MiMo 或 OpenAI 兼容接口。Rune 版还支持 [Hex 本地听写](rune/README.md#语音输入)。长文本粘贴后可转成 TXT 卡片。 |
| 消息时间与模型 | 用户消息下方按本机时区显示发送时间，精确到秒；模型选择器提供最近使用与收藏。 |

仪表盘设计参考：[AGY Context Dashboard](https://github.com/wycocoyu/agy-context-dashboard)。

## 界面截图

截图取自 Electron 版。Rune 版沿用官方原生界面，布局和部分交互有所不同，详见 [Rune 移植范围](rune/README.md#移植范围)。

**会话用量仪表盘**：在输入框底栏展开生成速度卡片，可切换会话解码、端到端速率等指标。

![输入框底栏与会话用量仪表盘的生成速度卡片](docs/images/usage-dashboard-in-composer.png)

<details>
<summary>生成速度卡片特写</summary>

![生成速度卡片特写：端到端速率、趋势及首 Token 延迟](docs/images/usage-speed.png)

</details>

<details>
<summary>会话时间轴</summary>

![悬停时间轴刻度时显示的轮次摘要和回复标题](docs/images/timeline-scrubber.png)

</details>

<details>
<summary>分支到新聊天（旧版界面）</summary>

![旧版 Mod 在回复底栏显示的分支按钮](docs/images/branch-to-new-chat.png)

新版 OpenCode 通过原生消息菜单提供会话分支功能。

</details>

## 兼容与排障

- **OpenCode Desktop 2.4.3–2.4.5、2.5.1（Windows）**通过官方 `app.asar` 副本集成检查。其他版本若不匹配，以安装日志为准。
- **Rune 2.6.3** 没有 `app.asar`。如果启动时提示找不到 Mod，请先确认已完成构建，并使用 `rune/` 下的脚本。
- **Electron** 官方更新可能覆盖补丁。更新 Mod 后，完全退出客户端再重新安装；如果客户端启动失败，先还原官方版。安装在非默认路径时，将 `OPENCODE_ASAR_PATH` 指向官方安装目录内的 `app.asar`，再运行脚本。
- OpenCode 2.4+ 使用[官方 `/goal`](docs/opencode-2.4.0-guide.md)；2.2.7–2.3.x 使用随包附带的 [Mod 目标插件](goal-plugin/README.md)。两者的目标记录不互通。

## 开发与发布

在源码目录运行 `npm test`。有 Electron 官方安装包副本时，可运行 `node bundle.check.mjs --asar "<app.asar 路径>"` 做集成检查。Rune 版可运行 `node rune/voice.check.mjs` 检查语音配置迁移与服务切换。

推送 `main` 只更新源码。发布时更新 `package.json` 并提交，推送对应的 `vX.Y.Z` 标签；[GitHub Actions](https://github.com/Arihara-Satoru/opencode-desktop-mod/actions/workflows/release.yml) 会自动测试并发布 ZIP 和 SHA-256 校验文件。

## 写在最后

当初做这个 Mod，是想让 OpenCode 的桌面端用起来更顺手。折腾了一圈，我发现自己还是更喜欢那些常用功能开箱就能用的工具。OpenCode 目前的桌面体验对我来说稍显精简，所以日常开发我还是决定回到 DSH。希望这里补上的这些小功能，也能让继续使用 OpenCode 的朋友少折腾一点。

[MIT License](LICENSE) · [反馈问题](https://github.com/Arihara-Satoru/opencode-desktop-mod/issues)
