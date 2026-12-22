/**
 * 天枢桌面端联动配置（config.yml `tianshu` 段）
 */
export class TianshuConfig {
  // 数据根目录（与桌面端 ~/.tianshu 隔离）
  dataRoot: string;
  // 聊天配置
  chat?: TianshuChatConfig;
  // 自动化调度配置（GA-T5：scheduler tick 间隔可配，E2E/测试缩短用）
  automation?: TianshuAutomationConfig;
  // 桌面工具桥配置（TB-T1：桥调用超时可配，E2E/测试缩短用）
  bridge?: TianshuBridgeConfig;
  // 安全门配置（2026-11-01 审查批：command/file gate 装配值面）
  security?: TianshuSecurityConfig;
  // relay 客户端配置（E2E-T2：端到端加密模式）
  relay?: TianshuRelayConfig;
  // 图编排 HTTP 节点守卫策略（逃生口 2026-11-04）
  graph?: TianshuGraphConfig;
  // 会话记录配置（RM 批：transcript.retention 保留期）
  transcript?: TianshuTranscriptConfig;
  // 是否启用与桌面端的握手
  handshake: boolean;

  static getDefault(): TianshuConfig {
    const defaultConfig = new TianshuConfig();
    defaultConfig.dataRoot = '~/.tianshu-server';
    defaultConfig.chat = TianshuChatConfig.getDefault();
    defaultConfig.automation = TianshuAutomationConfig.getDefault();
    defaultConfig.bridge = TianshuBridgeConfig.getDefault();
    defaultConfig.security = TianshuSecurityConfig.getDefault();
    defaultConfig.relay = TianshuRelayConfig.getDefault();
    defaultConfig.graph = TianshuGraphConfig.getDefault();
    defaultConfig.transcript = TianshuTranscriptConfig.getDefault();
    defaultConfig.handshake = true;
    return defaultConfig;
  }
}

/**
 * 安全门配置（config.yml `tianshu.security` 段，2026-11-01 审查批）：
 * sandboxEnabled=false 时两门旁路回 default（既有审批链）；缺省 true——
 * 内置敏感路径清单（已自 mirror 逐字移植）此前因 gate 未装配恒 fail-open，
 * 本段即装配值面。自定义规则与 mirror 安全中心（option 表）不同源——
 * server 侧以 config.yml 为配置口径（先例 chat/automation 段）
 */
export class TianshuSecurityConfig {
  sandboxEnabled: boolean;
  programBlacklist: string[];
  cmdAsk: Array<{ prefix: string[] }>;
  cmdAllow: Array<{ prefix: string[] }>;
  fileBlocklist: string[];
  fileAllowlist: string[];

  static getDefault(): TianshuSecurityConfig {
    const config = new TianshuSecurityConfig();
    config.sandboxEnabled = true;
    config.programBlacklist = [];
    config.cmdAsk = [];
    config.cmdAllow = [];
    config.fileBlocklist = [];
    config.fileAllowlist = [];
    return config;
  }
}

/** relay E2E 模式（spec 2026-10-18-relay-e2e §2.4 降级语义）：required
 * 缺省（安全批 J 收敛——移动端已接 e2e，拒明文业务帧为默认姿态）/
 * auto（未握手明文兼容旧控制端）/ off（忽略 hello） */
export type RelayE2eMode = 'auto' | 'required' | 'off';

/**
 * 天枢 relay 客户端配置（config.yml `tianshu.relay` 段，E2E-T2）
 */
export class TianshuRelayConfig {
  e2e: RelayE2eMode;

  static getDefault(): TianshuRelayConfig {
    const defaultConfig = new TianshuRelayConfig();
    defaultConfig.e2e = 'required';
    return defaultConfig;
  }
}

/**
 * 图编排 HTTP 节点守卫策略（config.yml `tianshu.graph` 段，逃生口
 * 2026-11-04）：缺省严拦（安全审查 S5/F1 语义零变化）——桌面端 mirror
 * 本机全放开不消费本段；server 部署态显式登记才放行。协议白名单/
 * metadata 三元组/链路本地段为硬边界，白名单与放开开关均不豁免
 */
export class TianshuGraphConfig {
  /** 整体放开内网（环回/私网/CGNAT + DNS 解析级内网；内网部署可一键） */
  allowPrivateNetwork: boolean;
  /** 显式放行清单：精确 IP / 精确域名 / IPv4 CIDR（192.168.1.0/24） */
  allowlist: string[];

  static getDefault(): TianshuGraphConfig {
    const config = new TianshuGraphConfig();
    config.allowPrivateNetwork = false;
    config.allowlist = [];
    return config;
  }
}

/**
 * 会话记录保留期（config.yml `tianshu.transcript.retention` 段，RM 批，spec
 * 2026-12-22 §4.1）：与桌面 option 行 transcriptsRetention 同名同义；缺省开启
 * 30 天。归一单份在 @tianshu/core/session-transcript 的 parseTranscriptRetention
 * ——不可解析按关闭处理并记告警（宁可不删）
 */
export class TianshuTranscriptRetentionConfig {
  enabled: boolean;
  days: number;

  static getDefault(): TianshuTranscriptRetentionConfig {
    const config = new TianshuTranscriptRetentionConfig();
    config.enabled = true;
    config.days = 30;
    return config;
  }
}

/**
 * 天枢会话记录配置（config.yml `tianshu.transcript` 段，RM 批）
 */
export class TianshuTranscriptConfig {
  retention: TianshuTranscriptRetentionConfig;

  static getDefault(): TianshuTranscriptConfig {
    const config = new TianshuTranscriptConfig();
    config.retention = TianshuTranscriptRetentionConfig.getDefault();
    return config;
  }
}

/**
 * 天枢桌面工具桥配置（config.yml `tianshu.bridge` 段，TB-T1）
 */
export class TianshuBridgeConfig {
  /** 桥调用超时（毫秒，缺省 30000——控制端桌面执行+审批等待合计；
   * spec §4.2 审批等待计入工具超时，用户可经此调大） */
  timeoutMs: number;

  static getDefault(): TianshuBridgeConfig {
    const defaultConfig = new TianshuBridgeConfig();
    defaultConfig.timeoutMs = 30_000;
    return defaultConfig;
  }
}

/**
 * 天枢自动化调度配置（config.yml `tianshu.automation` 段，GA-T5）
 */
export class TianshuAutomationConfig {
  /** 调度器 tick 间隔（毫秒，缺省 30000——mirror AutomationScheduler 同值；
   * server 常驻无头端，E2E/测试经此缩短快进） */
  tickMs: number;

  static getDefault(): TianshuAutomationConfig {
    const defaultConfig = new TianshuAutomationConfig();
    defaultConfig.tickMs = 30_000;
    return defaultConfig;
  }
}

/**
 * 工具审批模式（manual=挂起等远程应答，超时自动 deny；移动端 spec §4.3）
 */
export type ChatAccessMode = 'default' | 'auto-approve' | 'manual';

/**
 * 天枢聊天配置
 */
export class TianshuChatConfig {
  // 是否允许危险工具
  allowDangerousTools: boolean;
  // 删除保护：true（缺省）= rm 移入回收目录；false = 永久删除
  // （T6 复审 M3：自硬编码挪 config，mirror dataSafety 闭包的 config 面等价）
  deleteProtection: boolean;
  // 工具审批模式：default（缺省）= 需审批操作（写/门禁 ask）自动拒绝，文案
  // 提示 config 放行；auto-approve = 静默放行（等价 mirror 会话 full 模式）；
  // manual = 挂起等远程应答（session/approve 端点决议）
  accessMode: ChatAccessMode;
  // 审批挂起上限（manual 模式）：毫秒，缺省 300_000（5 分钟）超时自动 deny
  approvalTimeoutMs?: number;

  static getDefault(): TianshuChatConfig {
    const defaultConfig = new TianshuChatConfig();
    defaultConfig.allowDangerousTools = false;
    defaultConfig.deleteProtection = true;
    defaultConfig.accessMode = 'default';
    return defaultConfig;
  }
}

/**
 * 伴生模式固定用户（T1 裁定）：摘表 userId 为 Int 普通列无外键，
 * 本地伴生语义写死 userId=1（DTO 不收 userId）；JWT 多用户映射推迟到需要时再裁定。
 */
export const COMPANION_USER_ID = 1;
