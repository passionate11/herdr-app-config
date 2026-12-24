# Herdr App Config

Herdr App 自定义配置仓库（适配 **Herdr App 0.1.21**，含布局、混搭主题、自定义侧边栏 / 标签栏 / 顶栏 / 弹窗 Mod、快捷键与版本无关的 UI 可读性补丁），方便在多台 Mac 上同步或分享给同事使用。

## 包含内容

- `config/settings.json`、`config/keys.json`：90% 缩放、最小对比度、关闭提示音与快捷键配置（`Cmd+P` 绑定 `my-picker`、`Cmd+/` 绑定 `my-help`）
- `config/layouts/my-main.json`：基于 Sheet 骨架的主布局（绑定 `my-agents`、`my-tabs`、`my-pane`、`my-toast` 与 `Settings › Look` 选项）
- `config/themes/`：自定义主题（默认主力为暖米纸浅侧栏 + 深色 Mocha 终端 `catppuccin-soft-sidebar.json`，另附多套 Catppuccin / Nord / Rosé Pine 备选）
- `config/mods/my-agents/`：
  - 按 Space 彩色分区分组、分屏 `[` 括号 / 单 Tab `·` 对齐、同名分屏 `#2/#3` 去重与 Tab 分隔线
  - 休眠保留（`zz`）：退出 Agent 省内存但未关闭 Tab/Pane 时，保留在原 Space 分组框内（顶部显示 `活跃 · 休眠 zz`，Space 右上角显示 `活跃/总数`），支持右键一键 `Resume`（自动识别原会话 ID）或 `Hide from agents`
  - 点击状态圆点可切换「紫色等待标记（Job Waiting）」；运行中与等待可叠加显示（蓝色转圈 + 紫色内核点）
  - 支持右键菜单（标记未读/已读、等待标记、重命名 Agent、新建 `agy` Tab、置顶）与分屏独立未读保留
  - 可选兼容 `~/.gemini/antigravity-cli/live-state`（未配置时自动静默跳过，不影响正常使用）
- `config/mods/my-tabs/`：基于 `0.1.21` `sheet-tabs` 的圆角一体化 Tab 栏，含超宽溢出计数徽章（`‹ N` / `N ›` 与隐藏 Tab 列表弹窗）、右键 Pin 普通 Shell Tab 到侧边栏、深色激活标签高对比度
- `config/mods/my-pane/`：终端顶栏显示路径与 Git 分支（适配深色终端亮字），并在最右侧提供一键「到底」滚动按钮
- `config/mods/my-picker/`、`my-help/`、`my-prompt/`：独立克隆的弹窗 Mod，适配浅侧栏混搭主题输入框对比度，Herdr 客户端升级时不会被重置
- `config/mods/my-toast/`：静默 Agent 完成 / Needs you 原生弹窗（适用于用 Chief 统一接管通知的场景；**未安装 Chief 请使用 `./apply.sh --native-toast`**）
- `apply.sh` 内置可读性补丁：仅就地把内置 `palette` / `prompt` / `picker` / `help` / `files` / `changes` 中的 `.bg(t.background)` 替换为 `.bg(t.surface)`，不整文件覆盖客户端内置代码，跨版本安全

> 不会同步或覆盖本机运行态文件（`herdr-app.sock`、`view.json`、`window.json`、`telemetry/`、`data/` 及 `shared.json` 中的本机终端/Tab ID）。

## 安装与同步

> 首次使用请先安装并打开一次 **Herdr App**（初始化 `~/.config/herdr-app` 目录），再执行安装：

### 同事首次安装（未装 Chief，保留原生完成弹窗）

```bash
git clone https://github.com/passionate11/herdr-app-config.git ~/src/herdr-app-config
cd ~/src/herdr-app-config
./apply.sh --native-toast
```

> 如只想应用外观与自定义 Mod、保留你自己的 `settings.json` 与 `keys.json`（缩放、快捷键等），可追加 `--no-settings`：
> ```bash
> ./apply.sh --native-toast --no-settings
> ```

### 多台个人 Mac 同步（配合 Chief 使用）

```bash
git clone git@github.com:passionate11/herdr-app-config.git ~/src/herdr-app-config
cd ~/src/herdr-app-config
./apply.sh
```

### 后续拉取更新

```bash
cd ~/src/herdr-app-config && git pull && ./apply.sh          # 配合 Chief
# 或：
cd ~/src/herdr-app-config && git pull && ./apply.sh --native-toast
```

> 若 Herdr App 客户端升级覆盖了内置 `frame/palette/main.js` 等文件的输入框背景补丁，重新跑一次 `./apply.sh`（带同样参数）即可一键恢复；快捷键改动如未即时生效，重启一次 Herdr App 即可。

## 常用参数一览

| 参数 | 说明 |
| --- | --- |
| `--native-toast` | 移除 `my-main.json` 中的 `my-toast` 覆盖，保留 Herdr 原生 Agent 完成/需确认弹窗（**未装 Chief 推荐**） |
| `--no-settings` | 不覆盖本机 `settings.json` 与 `keys.json` |
| `--no-patches` | 跳过对内置 `palette`/`prompt`/`files`/`changes` 等文件的可读性补丁 |

## 在本机导出并推送改动

```bash
cd ~/src/herdr-app-config
./export.sh
git status
git add -A && git commit -m "Update Herdr App config" && git push
```
