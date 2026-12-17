# Hive · 蜂群

在 DeepSeek Harness 里，看一群蜜蜂把一次对话酿成蜜。

蜂后代表主会话，工蜂代表子智能体。它们会振翅离巢，掠过雏菊，带着花粉飞回来。点一只蜂，看看它刚刚做了什么。等工作告一段落，还可以从头重放整段协作。

[下载安装包](https://github.com/toolsetlink/dsh-hive/releases/latest) · [安装说明](#安装) · [回放](#飞行回放) · [反馈问题](https://github.com/toolsetlink/dsh-hive/issues)

![四只蜜蜂围绕蜂巢采集、回来送蜜的实际回放](https://raw.githubusercontent.com/toolsetlink/dsh-hive/main/docs/screenshots/flight.webp)

*画面由插件渲染，演示会话使用虚构的数据。*

## 安装

桌面版已在 DeepSeek Harness `0.3.0-rc.3` 验证。插件声明的版本范围为 `>=0.3.0-rc.3 <0.4.0`。3D 画面需要 WebGL 2，无法使用时会显示可点选的成员列表。

1. 在 DSH 左侧打开 **插件**，点击 **添加插件** 旁的下拉箭头，选择 **安装第三方插件**。
2. 将下面的发布包地址粘贴到 **包名或地址**，核对来源并安装。
3. 打开一段会话，选择顶部的 **蜂群** 标签页。窗口较窄时，在 **更多会话视图** 里选择 **蜂群**。也可以从右侧栏的新标签页打开迷你蜂园，点 **打开蜂园** 进入沉浸模式。如果标签页还没出现，等当前工作结束后重启 DSH。

```text
https://github.com/toolsetlink/dsh-hive/releases/download/v0.2.0/dsh-hive-0.2.0.tgz
```

**本地安装**　从 [v0.2.0 发行页](https://github.com/toolsetlink/dsh-hive/releases/tag/v0.2.0) 下载 [dsh-hive-0.2.0.zip](https://github.com/toolsetlink/dsh-hive/releases/download/v0.2.0/dsh-hive-0.2.0.zip)，解压到固定位置，在同一个输入框填入 `dsh-hive` 文件夹的绝对路径。这个目录应直接包含 `package.json`、`cordis.patch.yml` 和 `lib/`。安装后请保留该目录。也可下载 `.tgz` 并填入本地文件绝对路径。

**Web 版**　已安装 DSH CLI 的用户可在终端运行以下命令。

```sh
dsh plugin --profile web add 'https://github.com/toolsetlink/dsh-hive/releases/download/v0.2.0/dsh-hive-0.2.0.tgz'
dsh web
```

**更新和卸载**　在插件页找到 **蜂群 Hive**，卸载旧包后再添加新版。旧开发版 `dsh-hive` 和本项目共用投影视图，请避免同时启用。此版本通过 GitHub Releases 分发，包名为 `@toolsetlink/dsh-hive`。直接搜索无作用域的 `dsh-hive` 会找到其他作者的项目。GitHub 自动生成的 Source code 压缩包需要自行构建。

## 蜂园里有什么

- **出发与归巢**　会话开始后，蜂后从高处起飞，工蜂在花丛和巢口间穿梭。成功的工具调用和有输出的回复会送回一滴蜜。拖动画面可水平和垂直调整视角，右下角可复位。
- **成员档案**　点选蜜蜂或名册，查看成员的状态、最近动作和工具调用。蜂园最多同时绘制 12 只蜂，优先展示工作中的成员，名册与统计仍包含整个会话家族。
- **任务巢格**　团队任务板有任务时优先使用它，否则显示当前 DSH 任务树的叶子任务。任务全部完成且蜂群收工，才显示「满载归巢」。
- **收获**　每 10,000 个输出 token 酿成一罐蜜。打开「收获」可复制采蜜手记或保存 PNG。蜜量只代表输出量，工具错误会单独统计。
- **安静陪伴**　音效默认关闭。开启系统的减少动态效果后，蜂群保持静止，进度仍会更新。

![蜂群成员与飞行动态](https://raw.githubusercontent.com/toolsetlink/dsh-hive/main/docs/screenshots/garden.png)

## 飞行回放

点 **重放**，Hive 会按需读取当前会话和已知子会话的已有记录，按时间还原成员入场、工具调用、回复、任务进度和归巢。拖动时间轴前后查看，选择 0.5× 至 16× 调整速度。播完可选「再看一次」，也可以随时「回到实时」。

- 回放会压缩长等待，并给紧邻的动作留出观看时间。上方时钟显示原事件时间，进度条显示剪辑后的播放时长。
- 回放只读，不会重新调用模型、运行工具或写回会话。右侧栏继续显示实时数据。返回实时后再开始新一轮回放，即可包含新产生的记录。
- 历史无法完整读取时会标明「部分记录不可用」，对应成员仅回放可读的近期片段。未记录的内容无法还原。
- Hive 使用 DSH 自身的事件和投影，不另存聊天正文或工具结果，也不向第三方发送会话数据。界面可能显示文件名、命令摘要、搜索词和任务名称。分享截图或手记前请检查可见信息。

## 开发与打包

需要 Node.js 22.19+（22.x）或 24+，以及 pnpm 10.11.0。打包脚本在 macOS 和 Linux 上使用 npm、tar 和 zip。

```sh
git clone https://github.com/toolsetlink/dsh-hive.git hive
cd hive
pnpm install --frozen-lockfile
pnpm build
pnpm package
```

开发时将构建后的仓库目录作为本地插件添加到 DSH。`pnpm package` 依次执行类型检查、单元测试、构建和打包，输出 `dist/*.tgz`、`dist/*.zip` 和 `dist/SHA256SUMS`。下载发行附件后，可在同一目录下执行 `shasum -a 256 -c SHA256SUMS` 验证两份安装包。

- `src/host` 注册 DSH 会话投影，`src/shared` 保存实时与回放共用的事件处理逻辑。
- `src/client` 包含 Three.js 场景、可拖动的回放时间轴、会话视图和侧栏。
- [DSH 组合包开发文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)介绍了安装和 profile 机制。

## English

Hive is a 3D live view and replay for DeepSeek Harness. Under **Plugins**, open the menu next to **Add plugin**, choose the third-party install option and paste the [release tarball URL](https://github.com/toolsetlink/dsh-hive/releases/download/v0.2.0/dsh-hive-0.2.0.tgz). Open **Hive** inside a conversation. Click a bee to inspect its work, drag to orbit, or choose **Replay** to revisit recorded events without running the tools again.

## License

[Apache-2.0](LICENSE) · [Third-party notices](NOTICE)
