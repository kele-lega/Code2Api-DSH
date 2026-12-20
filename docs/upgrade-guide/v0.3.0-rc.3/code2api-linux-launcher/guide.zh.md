---
kind: upgrade-guide
description: "Linux 版 Code2Api DSH 直接打开图形应用，移除了旧的启动脚本。"
---

# Linux 版 Code2Api DSH 只保留一个应用入口

[English](guide.md) | 中文

## 变更

Code2Api DSH 0.1.2 的 Debian 安装包会在 `/usr/bin/code2api-dsh` 安装启动脚本。0.1.3 改由应用菜单直接打开图形程序，不再安装该脚本。安装包管理的应用菜单入口会自动更新。

## 迁移

1. 如果你自建的快捷方式调用了 `/usr/bin/code2api-dsh`，请将命令改为 `/opt/code2api-dsh/code2api-desktop`。若使用桌面入口文件，请设置 `Terminal=false`。
2. 从应用菜单或更新后的快捷方式打开 **Code2Api DSH**。工作台启动时不会弹出终端。再次启动时，原窗口会回到前台。
