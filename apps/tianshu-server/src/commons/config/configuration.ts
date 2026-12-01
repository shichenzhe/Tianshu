import { readFileSync, existsSync } from 'fs';
import * as yaml from 'js-yaml';
import { join } from 'path';
import * as _ from 'lodash';
import { applyJwtSecretEnv } from './env-secret';

/** 日志目录 env 覆盖名（桌面端 connections.ts 打包态 spawn 注入） */
export const LOG_DIR_ENV = 'TIANSHU_LOG_DIR';

const YAML_CONFIG_FILENAME = 'config/config.yml';
const filePath = join(__dirname, '../../../', YAML_CONFIG_FILENAME);
const envfilePath = join(
  __dirname,
  '../../../',
  `config/config.${process.env.NODE_ENV || 'development'}.yml`,
);

/** configuration 对象的消费面结构（YAML 动态面单跳断言）：本文件仅消费
 * database.url（DATABASE_URL env 挂载）、auth 段（JWT 密钥链）与 log 段
 * （日志目录外移）三处；其余段由 ConfigService.get<T> 泛型消费侧自兜底，
 * 本层不宣称全量形状。database 为脚手架 config.yml 必备段（loader 对基础
 * 配置isRequired 强制），缺段时与原 any 实现同态运行时 TypeError */
interface LoadedConfig {
  database: { url?: string };
  auth?: { jwt?: { secret?: string } };
  log?: { dir?: string; level?: string };
  [key: string]: unknown;
}

/**
 * 安全加载YAML配置文件
 * @param configPath 配置文件路径
 * @param isRequired 是否为必需文件
 * @returns 解析后的配置对象，如果文件不存在且非必需则返回空对象
 */
function loadConfigSafely(
  configPath: string,
  isRequired: boolean = true,
): Record<string, unknown> {
  if (!existsSync(configPath)) {
    if (isRequired) {
      throw new Error(`必需的配置文件不存在: ${configPath}`);
    }
    console.warn(`可选配置文件不存在，跳过加载: ${configPath}`);
    return {};
  }

  try {
    // as 单跳断言：yaml.load 返回 any——config.yml 均为 mapping 文档，
    // 断言到记录面（段级形状由各段实体 getDefault/resolve* 消费侧自兜底）
    return yaml.load(readFileSync(configPath, 'utf8')) as Record<
      string,
      unknown
    >;
  } catch (error) {
    throw new Error(
      `配置文件解析失败: ${configPath}, 错误: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

// 加载基础配置（必需）
const commonConfig = loadConfigSafely(filePath, true);

// 加载环境配置（可选，如果不存在则使用空对象）
const envConfig = loadConfigSafely(envfilePath, false);

// 合并配置（merge 结果消费面结构单跳断言，见 LoadedConfig 注释）
const configuration = _.merge(commonConfig, envConfig) as LoadedConfig;

/**
 * 日志目录外移（PK 终审 F1）：config.yml 的 log.dir 缺省 ./logs 相对 cwd——
 * 打包内嵌态 cwd=serverRoot，日志落 .app 包体（写包体反模式+随更新整包
 * 替换丢失）。桌面端 spawn 注入 TIANSHU_LOG_DIR 绝对路径，此处覆盖进配置
 * 对象（LoggerFactory 经 ConfigService 取 'log' 的正规消费路径）；未注入
 * 零改动（dev 态仓内 ./logs 现状不变）。与 TIANSHU_DB_URL 同族独立命名
 * （DATABASE_URL 会被顶层覆写，log 段无此问题但保持 env 家族一致口径）。
 */
export function applyLogDirEnv(
  config: { log?: { dir?: string } },
  env: Partial<Pick<NodeJS.ProcessEnv, 'TIANSHU_LOG_DIR'>>,
): { log?: { dir?: string } } {
  const fromEnv = env[LOG_DIR_ENV]?.trim();
  if (fromEnv) {
    config.log ??= {};
    config.log.dir = fromEnv;
  }
  return config;
}

process.env.DATABASE_URL = configuration.database.url;

// JWT 密钥外移 .env（spec §13 项 6）：config.yml 不含 auth.jwt.secret，
// env JWT_SECRET 优先覆盖。必须在 load 工厂内应用（F5 修复）——工厂由
// ConfigService 在 loadEnvFile 把 .env 装入 process.env 之后求值；若在
// 模块顶层执行则早于 dotenv，.env 的密钥永不胜出（随机兜底冒名顶替）
export default () => {
  applyJwtSecretEnv(configuration, process.env);
  applyLogDirEnv(configuration, process.env);
  return configuration;
};
