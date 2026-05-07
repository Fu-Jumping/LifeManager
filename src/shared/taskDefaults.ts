import type { AppSettings, ResolvedThemeMode, TaskQuadrant, TaskScene, TaskStatus } from '../types';
import { resolveConfiguredTheme } from './startupTheme';

type AIAssistantTaskSceneLike = TaskScene | 'habit';

export const getDefaultTaskColorForTheme = (theme: ResolvedThemeMode): string => {
  switch (theme) {
    case 'mist':
      return '#64748b';
    case 'sunrise':
      return '#faad14';
    case 'emerald':
      return '#10b981';
    case 'sky':
      return '#0EA5E9';
    case 'sunset':
      return '#722ed1';
    case 'soil':
      return '#374151';
    default:
      return '#10b981';
  }
};

export const getDefaultTaskColorFromSettings = (
  settings?: Pick<AppSettings, 'general'> | null,
): string => getDefaultTaskColorForTheme(resolveConfiguredTheme(settings?.general?.theme));

export const getFallbackTaskScene = (): TaskScene => 'life';

export const getFallbackTaskQuadrant = (): TaskQuadrant => 'q2';

export const getFallbackTaskStatus = (): TaskStatus => 'todo';

const normalizeTaskSceneHintText = (
  title?: string | null,
  description?: string | null,
): string => `${title ?? ''} ${description ?? ''}`
  .trim()
  .replace(/\s+/g, ' ')
  .toLocaleLowerCase();

const TASK_SCENE_HINT_RULES: Array<{
  scene: TaskScene;
  patterns: RegExp[];
}> = [
  {
    scene: 'study',
    patterns: [
      /课程|选修课|上课|听课|课堂|讲义|笔记|习题|题目|刷题|作业|考试|测验|quiz|exam|homework|assignment|course|lecture/i,
      /复习|预习|背书|文献|论文|开题|答辩|thesis|paper|study|review|notes|lab/i,
      /老师|导师|助教|实验|实验报告/i,
      /形式化方法|数据库|高数|线代|概率论|微电影|课程视频|课件|学习资料|课程材料|读书笔记/i,
      /整理.*(笔记|资料|材料)|归档.*(课程|资料|材料)|上传.*(网盘|备份)|代码学习|读书学习|看完.*笔记/i,
    ],
  },
  {
    scene: 'internship',
    patterns: [
      /实习|公司|客户|需求|排期|工单|提测|联调|上线|发版|缺陷|bug|版本|迭代|部署/i,
      /代码评审|评审|开发|调试|接口|api|deployment|release|\bpr\b|\bmr\b/i,
      /日报|周报|会议纪要|standup|sprint/i,
      /埋点|回归|告警|线上|排障|修复|灰度|发布|监控|复现|同步方案/i,
    ],
  },
  {
    scene: 'club',
    patterns: [
      /社团|学生会|协会|部门|干事|招新|宣发|宣传|海报|物料|摆台|拉赞助/i,
      /例会|彩排|主持|路演|值班|志愿|活动策划|活动复盘/i,
      /破冰|串词|签到|摊位|场控|主持稿|活动分工|到梦空间/i,
    ],
  },
  {
    scene: 'finance',
    patterns: [
      /记账|账单|预算|还款|报销|发票|花销|支出|收入|转账|缴费|退款/i,
      /理财|存钱|基金|股票|信用卡|花呗|借呗|finance|budget|invoice/i,
      /房租|水电|燃气|物业|分摊|工资|薪资|公积金|社保/i,
    ],
  },
  {
    scene: 'self_growth',
    patterns: [
      /复盘|反思|晨间|晚间|习惯|打卡|早睡|早起|冥想|专注训练/i,
      /跑步|健身|锻炼|拉伸|瑜伽|散步|体能/i,
      /自我提升|成长计划|成长复盘/i,
      /晨跑|夜跑|力量训练|核心训练|情绪觉察|情绪记录|自律训练|觉察记录/i,
    ],
  },
];

const TASK_SCENE_HINT_PRIORITY: TaskScene[] = [
  'study',
  'internship',
  'club',
  'finance',
  'self_growth',
];

export const normalizeAIAssistantTaskScene = (
  scene?: AIAssistantTaskSceneLike | null,
): TaskScene | undefined => {
  if (!scene) {
    return undefined;
  }

  return scene === 'habit' ? 'self_growth' : scene;
};

export const inferTaskSceneFromText = (
  title?: string | null,
  description?: string | null,
): TaskScene | undefined => {
  const normalizedText = normalizeTaskSceneHintText(title, description);
  if (!normalizedText) {
    return undefined;
  }

  let bestScene: TaskScene | undefined;
  let bestScore = 0;

  for (const scene of TASK_SCENE_HINT_PRIORITY) {
    const rule = TASK_SCENE_HINT_RULES.find((item) => item.scene === scene);
    if (!rule) {
      continue;
    }

    const score = rule.patterns.reduce(
      (count, pattern) => count + (pattern.test(normalizedText) ? 1 : 0),
      0,
    );

    if (score > bestScore) {
      bestScore = score;
      bestScene = scene;
    }
  }

  return bestScene;
};
