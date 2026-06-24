# 温室弹窗材质资产说明

本目录用于存放任务相关温室大弹窗的玻璃水汽材质资产。

## 当前资产

- `condensation-mist.png`：不规则柔雾遮罩，用于形成玻璃上的薄水汽。
- `condensation-droplets.png`：大小、透明度、形状不一的凝露水滴，用于避免规则点阵感。
- `condensation-streaks.png`：少量纵向流痕和边缘湿痕，用于增强玻璃真实感。

## 来源与许可

- 当前三张 PNG 均为项目内生成资产。
- 生成脚本：`scripts/assets/generate-greenhouse-condensation-textures.mjs`
- 生成方式：确定性随机种子 + 透明 PNG 绘制。
- 无外部版权依赖，无第三方图片下载来源。

## 后续替换规则

如果未来改用外部下载素材，必须先记录来源链接、下载日期、授权协议和允许再分发证据。不能用版权不明图片替换本目录资产。
