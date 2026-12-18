# OpenCode Desktop 2.6.3（Rune）移植

这一版在官方侧栏原有列表里按实际工作目录分组。同名目录按完整路径区分，同一目录在不同服务器上各自成组。目录标题可折叠，点击 `+` 从该目录新建草稿，悬停标题查看完整路径。置顶、行菜单、归档、状态和键盘导航沿用官方组件。「工作中」提供第二个入口，仍可从原目录或置顶区打开同一会话。

## Windows 双击启动

- `rune/应用桌面端补丁.cmd`：启动已编译的 Rune Mod，使用独立的桌面配置。
- `rune/还原官方原版.cmd`：启动官方客户端，使用原有配置。已打开的 Mod 窗口可以手动关闭。

这两个入口调用根目录的 `OpenCode-Rune-Mod.cmd`，请保留它们的相对位置。构建脚本将 Mod 复制到 `%LOCALAPPDATA%\opencode-desktop-mod\bin\2.6.3\opencode-desktop.exe`。双击启动时，Mod 的桌面配置保存在 `%LOCALAPPDATA%\opencode-desktop-mod\rune-2.6.3`。

## Windows 源码构建

需要 PowerShell 7、Git、Rustup 和 Visual Studio C++ Build Tools。从 [OpenCode v2.6.3](https://github.com/anomalyco/opencode/releases/tag/v2.6.3) 下载并解压官方源码，然后在 Mod 根目录运行：

```powershell
pwsh -File ./build-rune.ps1 -Source 'D:\源码\opencode-2.6.3'
```

构建使用该源码自带的 `rust-toolchain.toml` 和 `Cargo.lock`。加 `-CheckOnly` 可检查补丁能否应用。使用同一份补丁时可以重复构建；更新补丁后，请重新解压干净的官方 2.6.3 源码，并先关闭正在运行的 Mod 以释放独立 EXE。

在 `packages/desktop` 下使用单独的配置目录预览官方离线数据：

```powershell
$env:RUNE_DIRS_ROOT = Join-Path $env:LOCALAPPDATA 'opencode-desktop-mod\fixture-2.6.3'
$fixture = (Resolve-Path 'apps/desktop/assets/fixture.json').Path
./target/dev-fast/opencode-desktop.exe --fixture $fixture --scene new-navigation-busy
```

要启动本地构建版，可在另一个 PowerShell 窗口设置不同的 `RUNE_DIRS_ROOT`，再运行同一个 EXE（省略 `--fixture` 和 `--scene`）。构建版的桌面数据保存在指定目录。若偏好设置里已选顶部或侧边标签，切换为 **侧栏（会话列表）** 即可看到目录分组。

## 移植范围

- 侧栏目录分组、目录新建、草稿归组、工作中快捷入口。
- 会话左缘时间轴居中显示，每条已加载的用户消息（含本地缓存历史）对应一格；当前轮高亮，长列表可滚动。鼠标移入时间轴后自动逐页补载更早的消息，切换会话后停止继续请求。悬停可看发送时间、摘要、附件和回复标题，点击刻度跳到提问，点击标题通过原生查找定位到回复。消息时间按本地时区显示到秒。
- 常规模型选择器的「收藏」「最近使用」为额外入口，保留提供商、Free 分区和键盘导航。
- `/btw` 或 `Alt+B` 打开伴侣问答，面板内 `+` 新建独立提问，`Alt+Q` 把选中文本放入可移除的引用条。独立选模使用服务端的文本生成接口，带入近期已加载的主会话摘要。
- 输入框底栏点击速率，展开会话解码、端到端、最新解码和峰值卡片及趋势图；点「仪表盘」可查看累计 Token、缓存和费用，以及上下文和额度入口。窄窗口保留速率入口。速率和累计 Token 按当前已加载消息计算，未加载的历史不在其中。
- 小米 MiMo 在麦克风右键设置中配置。相同供应商和接口下，密钥留空会保留原密钥；更换接口须重新填写。遇到 401 请核对与接口匹配的 API Key；无需安装 Hex。
- 长纯文本可在粘贴或发送时转为 TXT；正文左右两侧的宽度轨道悬停时高亮，两边均可拖拽，双击可切换宽度预设。
- Windows 下，支持的本地文档可从链接右键菜单交给默认应用，网页链接可用系统浏览器打开。

## 语音输入

右键输入框的麦克风选择 **小米 MiMo**、**OpenAI 兼容接口** 或 **Hex（本地离线）**。MiMo 和 OpenAI 分别保存配置，密钥保存在系统凭据库。切换到 Hex 时保留已有配置，切回时可以选择「使用已保存的配置」。录音期间请先停止录音再切换。

要使用 Hex，先[安装并打开 Hex](https://anoma.ly/hex/)，在 Hex 内下载并选择语音模型（中文可试 Qwen3-ASR 0.6B）。选择 Hex 后，点击麦克风启动 OpenCode 原生本地听写，再点停止，识别结果插入输入框。Hex 不可用时不会自动切换到云端。转写后的文字仍会在你发送消息时交给当前聊天模型。
