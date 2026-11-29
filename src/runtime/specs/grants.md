# grants

## Purpose
路径授权：哪条路径能读、哪条能写、用户经对话框给出去的许可怎么算。
规则原文见 [架构](../../../docs/architecture.md) §6.1，这本册子把它钉成可执行的结果。

### Requirement: 应用自己的地盘自由读写
每个应用的数据目录是 `~\.airship\data\<id>\`（它自己那一族，可直接放文件），缓存是它下面的 `cache\`。

#### Scenario: GR-001 自己目录里的文件直接读得到
- **WHEN** 应用读自己数据目录里一个存在的文件
- **THEN** 拿到内容；读它的 `cache\` 同样直接给
- **AND** 这份读写不需要任何清单声明，与对话框许可互不牵扯

#### Scenario: GR-002 别的应用的地盘读不到也写不进
- **WHEN** airship-ffmpeg 试着读写 `~\.airship\data\airship-s3\` 下的路径
- **THEN** 拒，原因读得到「No read access: <路径> (only the app's data dir is readable; pick other files with the file dialog first)」
- **AND** 写同样被拒，原因是「No write access: <路径> (only the app's data dir is writable; pick the target with the save-as dialog)」

#### Scenario: GR-003 越界拼路径在解析这一步就挡住
- **WHEN** 应用把 `..` 拼进 `resolveInData` 的段里，想跳出自己目录
- **THEN** 拒，原因读得到「Path escape: ../x resolves outside <id> 的数据目录」

### Requirement: 其余路径必须本次会话里用户显式选中
#### Scenario: GR-005 对话框选中的文件才读得到
- **WHEN** 用户经"打开文件"选中一个应用目录外的文件
- **THEN** 这个路径立刻可读，目录本身仍不可读（只授了文件那一层）
- **AND** 没被选中的第二个路径读不到

#### Scenario: GR-006 选中目录，后代跟着可读
- **WHEN** 用户经"选择文件夹"选中一个目录
- **THEN** 该目录与其下任意深度的路径都读得到

#### Scenario: GR-007 要输出落在源文件同目录的应用，得显式请求父目录授权
- **WHEN** 带 `grantParentDir` 的文件选择完成后
- **THEN** 选中文件的父目录也进了可读集合（"输出文件已存在"这类校验才查得到）
- **AND** 不带这个选项时只授文件本身

#### Scenario: GR-008 另存为只开放选中的那一个写入目标
- **WHEN** 用户经"另存为"选定一个路径
- **THEN** 那个路径可写，它所在目录的**另一个**文件仍不可写
- **AND** 同目录被授权了**读**，好让外部命令写完能回读校验

#### Scenario: GR-009 授权条数查得到，给诊断用
- **WHEN** 问某应用现在被授权了多少条
- **THEN** 返回读与写两个计数，与上面几步给出去的许可一致

<!--
  GR-004（共享命名空间声明了才碰得到）于 2026-11-28 显式删除：共享命名空间整族退场，
  与 bridge.md BR-007 同批——书库唯一的消费者是 Reader，数据落点改到它自己的数据目录，
  路径表里不再有任何"runtime 托管的共享区"条目。编号不复用。
-->
