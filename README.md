# Herdr App Config

个人 Herdr App 自定义配置仓库（布局、主题、侧边栏/标签栏/通知 Mod、快捷键与混搭主题 UI 补丁），用于在多台 Mac 之间同步外观和交互配置。

## 包含内容

- `config/settings.json`、`config/keys.json`：缩放、对比度、提示音与快捷键配置
- `config/layouts/my-main.json`：基于 0.1.20 Sheet 骨架的主布局（绑定 `my-agents`、`my-tabs`、`my-pane`、`my-toast` 与 `Settings › Look` 选项）
- `config/themes/`：自定义主题（当前主力为暖米纸侧边栏 + 深色 Mocha 终端 `catppuccin-soft-sidebar.json`，另附多套 Catppuccin / Nord / Rosé Pine 备选）
- `config/mods/my-agents/`：按 Space 彩色分区分组、分屏 `[` 括号 / 单 Tab `·` 对齐、同名分屏 `#2/#3` 去重、清晰 Tab 分隔线、紫标等待状态、右键菜单（含 `+ New agy tab`）
- `config/mods/my-tabs/`：基于 0.1.20 `sheet-tabs` 的圆角一体化 Tab 栏 + Pin 普通 Shell Tab 到侧边栏
- `config/mods/my-pane/`：基于 0.1.20 `sheet-pane` 的终端顶栏（显示路径与 Git 分支 + 适配深色终端亮字）
- `config/mods/my-toast/`：静默 agent 完成/需要确认弹窗（本机由 Chief 接管；若另一台未装 Chief，可在 `my-main.json` 中删去 `"toast": "my-toast"` 恢复原生弹窗）
- `config/patches/`：适配「浅暖侧栏 + 深色终端」混搭时弹窗输入框与面板的可读性补丁（`prompt`、`picker`、`palette`、`help`、`files`、`changes`）

> 不会同步本机运行态文件（`herdr-app.sock`、`view.json`、`window.json`、`telemetry/`、`data/` 及 `shared.json` 中的本机终端/Tab ID）。

## 在另一台 Mac 上安装 / 同步

> 首次安装请先打开一次 Herdr App（初始化内置 `mods/` 与 `frame/` 目录），再执行同步：

```bash
git clone git@github.com:passionate11/herdr-app-config.git ~/src/herdr-app-config
cd ~/src/herdr-app-config
./apply.sh
```

后续同步最新配置：

```bash
cd ~/src/herdr-app-config && git pull && ./apply.sh
```

## 在当前 Mac 上导出并推送改动

修改完外观或 Mod 后，导出并提交推送：

```bash
cd ~/src/herdr-app-config
./export.sh
git status
git add -A && git commit -m "Update Herdr App config" && git push
```

> 若 Herdr App 客户端大版本升级覆盖了内置 `mods/` 中的可读性补丁，重新跑一次 `./apply.sh` 即可恢复。
