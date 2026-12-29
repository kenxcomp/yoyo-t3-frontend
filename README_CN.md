# Yoyo

**T3 Code 的非官方前端。** [English](./README.md) · 简体中文

Yoyo 与 T3 Tools, Inc. 没有关联，也未获其认可或由其维护。它是基于 T3 Code 源代码的非官方复刻版本。

当编程智能体同时处理多个项目时，它们的问题会散落在许多对话里。Yoyo 在 T3 Code 桌面应用中增加一个页面，把需要你处理的事集中起来，并显示其他任务的进展。

![总台页面显示某个项目的一个问题和三个可选答案，其中一个是推荐答案](./docs/user/images/yoyo/hub.webp)

## 增加了什么

- **总台。** 逐个显示所有项目中等你回答的问题。选一个答案，或自己写。
- **项目组。** 显示每个任务从计划到交付的进度，需要你处理的排在最前面。
- **审阅。** 你不在时替你做了哪些决定，以及原因。
- **重试。** 让多个模型重做某一轮，比较结果后采纳其中一个。
- **模型。** 决定由哪个模型来计划、实现、测试和审查。
- **六套主题**，每套都有浅色和深色。

其他功能与 T3 Code 相同。Yoyo 只替换桌面应用的界面，你随时可以切换回去。

## 环境要求

- macOS
- T3 Code 桌面应用 0.1.18
- Node <!-- yoyo-bundle:node-range -->22 系列需 22.16 或更高，23 系列需 23.11 或更高，或者 24.10 及以后的版本<!-- /yoyo-bundle:node-range -->
- Python 3.9 或更高版本
- Git

## 安装

1. 获取前端。

   <!-- yoyo-bundle:directory-install -->

   从 [Releases](https://github.com/kenxcomp/yoyo-t3-frontend/releases) 下载压缩包，解压到一个会长期保留的文件夹。

   <!-- /yoyo-bundle:directory-install -->

2. 在 T3 Code 中选择 **查看 → 使用自定义前端…**，选中包含 `index.html` 的文件夹，然后选择 **信任并使用**。

3. 选择侧边栏底部的 **Yoyo**。页面会显示一条命令，复制后在终端里运行一次。如果前端位于 t3extensions 的标准文件夹，命令是：

   <!-- yoyo-bundle:install-command -->

   ```sh
   sh ~/.t3-extensions/active/yoyo-package/setup install
   ```

   <!-- /yoyo-bundle:install-command -->

   它会安装一个小型助手程序。如果你还没有 Yoyo 的智能体技能，也会一并安装。它不会下载任何内容。

4. 回到页面。macOS 会询问是否允许这个窗口使用 Yoyo。如果对话框和页面显示的代码相同，选择**允许**。

[Yoyo 指南](./docs/user/yoyo.md)（英文）介绍了页面的每个部分。

## 更新

用与首次安装相同的方式获取新版本，然后再次运行页面上的命令：

<!-- yoyo-bundle:update-command -->

```sh
sh ~/.t3-extensions/active/yoyo-package/setup install
```

<!-- /yoyo-bundle:update-command -->

每个版本只对应一个 T3 Code 版本。如果 T3 Code 先更新了，请先用 **查看 → 恢复内置前端** 切换回去，等对应的版本发布后再使用。

## 移除

<!-- yoyo-bundle:restore-order -->

1. 移除 Yoyo 安装的助手程序和技能：

   <!-- yoyo-bundle:uninstall-command -->

   ```sh
   sh ~/.local/share/yoyo-t3-frontend/setup uninstall
   ```

   <!-- /yoyo-bundle:uninstall-command -->

2. 在 T3 Code 中选择 **查看 → 恢复内置前端**。
3. 删除前端所在的文件夹。

<!-- /yoyo-bundle:restore-order -->

你的 Yoyo 记录和设置会保留在 `~/.config/t3-workflow`。

## 它能访问什么

**只有信任这个仓库时才安装。** 与所有自定义前端一样，Yoyo 以 T3 Code 窗口的权限运行。它可以读取你的对话、访问已连接的机器并运行命令。

- **助手程序**以你的账号在这台 Mac 上运行，并在你登录时启动。它把页面与你的 Yoyo 记录连接起来，只接受来自这台 Mac 的连接。
- **macOS 会对每个窗口单独询问**，因为其他程序可能会冒充这个页面。代码可以证明请求来自你面前的窗口。密钥只保存在内存中，所以重新加载窗口后会再次询问。
- **T3 Code 自身的使用数据**与此无关。它包含什么、如何关闭，请看[产品使用数据](./docs/user/telemetry.md)（英文）。

## 更多图片

![项目组页面显示一个等待决定的任务、两个进行中的任务和三个已完成的任务](./docs/user/images/yoyo/groups.webp)

![重试页面显示三个模型的结果，已选中第一个](./docs/user/images/yoyo/retry.webp)

## 问题与反馈

请在[本仓库的 issue](https://github.com/kenxcomp/yoyo-t3-frontend/issues) 中反馈问题，不要反馈给 T3 Code 的开发者。如果窗口一直空白或显示错误，选择 **查看 → 恢复内置前端**。这个菜单属于桌面应用，始终可用。

关于 T3 Code 本身，请看它的[文档](./docs/README.md)（英文）。要从源代码构建这个前端，请看[自定义前端](./docs/user/custom-frontends.md)（英文）。

## 许可证与致谢

Yoyo 基于 T3 Tools, Inc. 的 [T3 Code](https://github.com/pingdotgg/t3code) 源代码制作。原始代码和修改部分都采用 [MIT 许可证](./LICENSE)，[NOTICE.md](./NOTICE.md) 说明了各部分的来源。

该许可证只涵盖源代码。T3 Code 的名称、标志和图标属于 T3 Tools, Inc.，详见 [TRADEMARK.md](./TRADEMARK.md)。
