// src-react/domains/ai/uitest/components/ui-classes.ts
/**
 * uitest 域共用的类名串。DR 批2 Task 8 修复轮 1 起有这个文件（起初只有运行记录页
 * 一侧引它）；DR 批4 Task 15 起全域都引，域内散落的同款字面量与私有同值常量一并
 * 收拢到这里（台账 P3-70，裁定 B4-39）。
 * 下面每一串在域内只留这一份定义——tests/uitest/ui-classes.test.ts 读源码文本
 * 守着（值逐字钉死、每串只出现一次），别处不再写字面量，也不另起同值的私有常量。
 * - HOVER_CLASS：规范里的触发按钮悬停效果——悬停时底色 / 文字 / 边框跟随主题。
 * - POPOVER_CLASS：规范里的弹出层边框——半透明边框、圆角、投影（下拉、菜单、
 *   对话框的内容层）。
 * - STICKY_HEADER_CLASS：粘住表格表头的类名串——给裸 <table> + 表格基件的
 *   <TableHeader> 用（粘住的表头要贴着真正的滚动容器，且配分离边框模型，边框
 *   挪到单元格；做法见 runs-table.tsx 表格处的说明）。用例 / 运行记录 / 凭据三张
 *   表的表头都引它。
 * - LIST_FRAME_CLASS：团队页行列表（中心用例、调度、运行、团队凭据）的外框——圆角
 *   边框盒，行与行之间一条分隔线代替行距（裁定 B4-25，DR55「表格样式」的落地：
 *   行是两行的卡片式信息，不做带列头的 <table>）。行自己不带圆角；overflow-hidden
 *   是为了把首尾两行悬停底色的直角裁进外框的圆角（行里的菜单、提示都是 portal 或
 *   fixed 定位的浮层，不会被裁）。
 * - 表格骨架四串（用例 / 运行记录 / 凭据三张表逐字相同，同样是裸 <table> + 分离
 *   边框模型）：TABLE_FRAME_CLASS 是外框（真正的滚动容器），BARE_TABLE_CLASS 是
 *   <table> 本体，TABLE_HEAD_ROW_CLASS 是表头那一行（关掉 tr 的边框、去掉基件行
 *   的悬停底色），TABLE_BODY_ROW_BORDER_CLASS 是表体行的边框（挂在单元格上，末行
 *   的 td 不带下边框）——不可点的行（凭据表）在它前面拼一个透明底的悬停类。
 * - CARD_FRAME_CLASS：概览页区块卡与指标卡的外框（圆角边框盒 + 内边距）。
 * - SELECT_TRIGGER_CLASS：下拉触发器的基串（高度、自适应宽、最小宽度、间距、
 *   边框色）——概览页与运行记录页的时间范围下拉逐字相同；宽度不同的触发器不套
 *   它（运行记录页的触发方式下拉更宽），各写各的。
 *
 * 怎么拼接：类名整串就是某一串的，直接引常量；带额外修饰的把修饰写在前面、常量
 * 接在后面——`h-7 ${HOVER_CLASS}`、cn("max-w-md", POPOVER_CLASS)——DOM 上的类名
 * 次序与写成一份字面量时相同，不另起私有常量。修饰本来就在后面的照原次序写
 * （steps-editor 的录制开关：悬停串在前、录制态的修饰在后）。
 */

export const HOVER_CLASS =
  "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";

export const POPOVER_CLASS = "border border-border/50 rounded-lg shadow-lg";

export const STICKY_HEADER_CLASS =
  "sticky top-0 z-10 bg-background [&_tr]:border-b-0 [&_th]:border-b [&_th]:border-primary/10";

export const LIST_FRAME_CLASS =
  "rounded-lg border border-border/50 divide-y divide-border/50 overflow-hidden";

export const TABLE_FRAME_CLASS =
  "min-h-0 flex-1 overflow-auto rounded-lg border border-border/50";

export const BARE_TABLE_CLASS =
  "w-full caption-bottom text-sm border-separate border-spacing-0";

export const TABLE_HEAD_ROW_CLASS = "border-b-0 hover:bg-transparent";

export const TABLE_BODY_ROW_BORDER_CLASS =
  "border-b-0 [&_td]:border-b [&_td]:border-primary/8 [&:last-child_td]:border-b-0";

export const CARD_FRAME_CLASS =
  "flex flex-col gap-3 rounded-lg border border-border/50 p-4";

export const SELECT_TRIGGER_CLASS =
  "h-7 w-auto min-w-[104px] gap-1 border-border/50";
