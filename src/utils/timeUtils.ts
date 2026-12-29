// src/utils/timeUtils.ts
import dayjs from 'dayjs';
import type { GeneratedIconName } from '../assets/generated-icons/generatedIconManifest';
import type { AppSettings } from '../types';
import { formatTime } from './dateFormatting';
import { normalizeDayStartHour, parseHourMinute, parseStrictDateInput } from './logicalDate';
export { formatDate, formatDateRange, formatMonthDay, formatMonthTitle, formatTime } from './dateFormatting';

type DateInput = string | Date | dayjs.Dayjs;
type CompanionScene = 'day_open' | 'afternoon_steady' | 'busy_day' | 'light_day' | 'focused_day' | 'evening_wrap' | 'late_night';

export type CompanionGreetingContext = {
    now?: Date;
    plannedCount?: number;
    focusMinutes?: number;
};

type CompanionGreetingResult = {
    greeting: string;
    iconName: GeneratedIconName;
    supportingText: string;
    scene: CompanionScene;
};

type CompanionCopy = {
    withName: string[];
    withoutName: string[];
    supporting: string[];
};

const COMPANION_SCENE_ICON_NAMES: Record<CompanionScene, GeneratedIconName> = {
    day_open: 'companion-day-open',
    afternoon_steady: 'companion-light-day',
    busy_day: 'companion-busy-day',
    light_day: 'companion-light-day',
    focused_day: 'companion-focused-day',
    evening_wrap: 'companion-evening-wrap',
    late_night: 'companion-late-night',
};

const COMPANION_COPY: Record<NonNullable<AppSettings['companion']['tone']>, Record<CompanionScene, CompanionCopy>> = {
    gentle: {
        day_open: {
            withName: [
                '早上好，{name}。今天照常开始。',
                '早上好，{name}。先把日期记下，再看手头的事。',
                '新的一天到了，{name}。先从眼前这一件写起。',
                '早上好，{name}。今天照平常的步子来。',
                '早上好，{name}。先做第一件事，后面自然有头绪。',
                '今天开始了，{name}。先把桌前理一理。',
            ],
            withoutName: [
                '早上好。今天照常开始。',
                '早上好。先把日期记下，再看手头的事。',
                '新的一天到了。先从眼前这一件写起。',
                '早上好。今天照平常的步子来。',
                '早上好。先做第一件事，后面自然有头绪。',
                '今天开始了。先把桌前理一理。',
            ],
            supporting: [
                '先把第一件事做完，后面就顺了。',
                '页眉写上日期，一天也就开始了。',
                '不必急着赶，照常做就好。',
                '先把手头的事理清，再往下写。',
                '今天先求稳，不必求快。',
                '动一动笔，事情就有了头绪。',
            ],
        },
        afternoon_steady: {
            withName: [
                '下午好，{name}。按现在的步子往下做就行。',
                '{name}，午后这段时间，先顾眼前这一件。',
                '下午了，{name}。把剩下的事理一理。',
                '{name}，过半天了，照常稳稳往前走。',
                '下午好，{name}。挑一件容易落手的先办。',
                '{name}，午后正好把零碎进度补一补。',
            ],
            withoutName: [
                '下午好。按现在的步子往下做就行。',
                '午后这段时间，先顾眼前这一件。',
                '下午了。把剩下的事理一理。',
                '过半天了，照常稳稳往前走。',
                '下午好。挑一件容易落手的先办。',
                '午后正好把零碎进度补一补。',
            ],
            supporting: [
                '歇口喝点水，再接着往下看。',
                '午后不急着赶，做完一件算一件。',
                '把上午没收完的尾顺手收一收。',
                '留一点余地，后半天更稳当。',
                '顺着清单往下划，心里更有底。',
                '照常记下进度就好。',
            ],
        },
        busy_day: {
            withName: [
                '{name}，今天事情不少，先做最要紧的一件。',
                '{name}，今天排得满，先把手头这件办完。',
                '{name}，事情多的时候，更要按次序来。',
                '{name}，今天先顾眼前，别一下铺得太开。',
                '{name}，事情一件一件办，总能办到头。',
                '{name}，今天先从最容易落手的地方开始。',
            ],
            withoutName: [
                '今天事情不少，先做最要紧的一件。',
                '今天排得满，先把手头这件办完。',
                '事情多的时候，更要按次序来。',
                '今天先顾眼前，别一下铺得太开。',
                '事情一件一件办，总能办到头。',
                '今天先从最容易落手的地方开始。',
            ],
            supporting: [
                '清单长一点也无妨，先完成一项再说。',
                '先紧后缓，心里会安稳些。',
                '只管往下做，不必总看还剩多少。',
                '今天先求有头有尾。',
                '把最难的留到状态稳时再碰。',
                '先把手边这一项落定。',
            ],
        },
        light_day: {
            withName: [
                '{name}，今天事情不多，慢慢记就好。',
                '{name}，今天页上空些，也很清爽。',
                '{name}，今天不算忙，照平常写几句就好。',
                '{name}，今天留得出空，也算一件好事。',
                '{name}，今天从容些，不妨把步子放稳。',
                '{name}，今天轻一点，照旧过这一日。',
            ],
            withoutName: [
                '今天事情不多，慢慢记就好。',
                '今天页上空些，也很清爽。',
                '今天不算忙，照平常写几句就好。',
                '今天留得出空，也算一件好事。',
                '今天从容些，不妨把步子放稳。',
                '今天轻一点，照旧过这一日。',
            ],
            supporting: [
                '有空的时候，把零碎事顺手收一收。',
                '今天不急，慢慢写也来得及。',
                '空一点并不算少做。',
                '能静下来记几句，也很好。',
                '把要紧的小事先做了。',
                '今天适合把事情做得整齐些。',
            ],
        },
        focused_day: {
            withName: [
                '{name}，今天已经做了不少，先歇一歇再看。',
                '{name}，今天手上有进展，先缓口气。',
                '{name}，今天这一阵做得扎实，歇歇也好。',
                '{name}，今天已经用了不少心力，先停一停。',
                '{name}，写到这里，先松松肩背。',
                '{name}，今天有些成绩，先把气息放稳。',
            ],
            withoutName: [
                '今天已经做了不少，先歇一歇再看。',
                '今天手上有进展，先缓口气。',
                '今天这一阵做得扎实，歇歇也好。',
                '今天已经用了不少心力，先停一停。',
                '写到这里，先松松肩背。',
                '今天有些成绩，先把气息放稳。',
            ],
            supporting: [
                '做过的事记下来，心里更有数。',
                '先歇一会儿，再接着做也不迟。',
                '有进展的时候，更要留一点余地。',
                '手头先停一下，思路反而更清楚。',
                '这一段已经不短了，歇口气正好。',
                '记上一笔，再看下一步。',
            ],
        },
        evening_wrap: {
            withName: [
                '晚上好，{name}。今天辛苦了。',
                '晚上好，{name}。先把今天记到这里。',
                '{name}，一天到这会儿，也该收一收了。',
                '晚上好，{name}。写几句就歇一歇。',
                '{name}，今天过得怎样，慢慢写下来吧。',
                '晚上好，{name}。今天先求写下，不求写满。',
            ],
            withoutName: [
                '晚上好。今天辛苦了。',
                '晚上好。先把今天记到这里。',
                '一天到这会儿，也该收一收了。',
                '晚上好。写几句就歇一歇。',
                '今天过得怎样，慢慢写下来吧。',
                '晚上好。今天先求写下，不求写满。',
            ],
            supporting: [
                '能记下几句，今天就不算白过。',
                '没写完的事，明天再看也行。',
                '把今天收一收，心里会清楚些。',
                '写得短一点，也算交代过今天。',
                '有些话不必多，记下来就好。',
                '先收尾，再休息。',
            ],
        },
        late_night: {
            withName: [
                '夜深了，{name}。能放的先放一放。',
                '夜深了，{name}。写完这一点就歇吧。',
                '{name}，已经很晚了，早点休息。',
                '夜里了，{name}。今天先记到这里。',
                '{name}，钟点不早了，明天再续也行。',
                '夜深了，{name}。手头这点写完就停。',
            ],
            withoutName: [
                '夜深了。能放的先放一放。',
                '夜深了。写完这一点就歇吧。',
                '已经很晚了，早点休息。',
                '夜里了。今天先记到这里。',
                '钟点不早了，明天再续也行。',
                '夜深了。手头这点写完就停。',
            ],
            supporting: [
                '夜里不宜久坐，差不多就歇下。',
                '明天的事，留到明天也不晚。',
                '写几句作个记号，就可以合上了。',
                '今天到这里，也算有个收尾。',
                '先休息，明天再翻这一页。',
                '该收笔的时候，就早些收笔。',
            ],
        },
    },
    calm: {
        day_open: {
            withName: [
                '早上好，{name}。今天照旧。',
                '早上好，{name}。先记日期，再看事情。',
                '新的一天到了，{name}。先做眼前这一件。',
                '早上好，{name}。照平常的次序来。',
                '早上好，{name}。先把今天这一页翻开。',
                '早上好，{name}。先从手边这件事起。',
            ],
            withoutName: [
                '早上好。今天照旧。',
                '早上好。先记日期，再看事情。',
                '新的一天到了。先做眼前这一件。',
                '早上好。照平常的次序来。',
                '早上好。先把今天这一页翻开。',
                '早上好。先从手边这件事起。',
            ],
            supporting: [
                '先写一笔，事情就有了开头。',
                '照常做，心里更稳些。',
                '不必着急，按次序就好。',
                '先把桌前理一理。',
                '先把今天的头一行写下。',
                '照着手边的次序慢慢来。',
            ],
        },
        afternoon_steady: {
            withName: [
                '下午好，{name}。照常往下推进。',
                '{name}，午后这段时间，按次序办就行。',
                '下午了，{name}。先做最顺手的一项。',
                '{name}，半天过去了，继续稳着来。',
                '下午好，{name}。把眼前的事落定。',
                '{name}，午后适合理清手边进度。',
            ],
            withoutName: [
                '下午好。照常往下推进。',
                '午后这段时间，按次序办就行。',
                '下午了。先做最顺手的一项。',
                '半天过去了，继续稳着来。',
                '下午好。把眼前的事落定。',
                '午后适合理清手边进度。',
            ],
            supporting: [
                '喝口水，继续往下办。',
                '不急不慢，按顺序来。',
                '上午留下的事，顺手收一收。',
                '做完一项，再看下一项。',
                '把节奏放平，后半天更清静。',
                '记下做过的，心里有数。',
            ],
        },
        busy_day: {
            withName: [
                '{name}，今天事情多，先做最紧的一件。',
                '{name}，先把手头这项办完。',
                '{name}，事情多，更要有次序。',
                '{name}，今天先顾眼前。',
                '{name}，今天先把最要紧的排在前头。',
                '{name}，事情虽多，先把一件一件理出来。',
            ],
            withoutName: [
                '今天事情多，先做最紧的一件。',
                '先把手头这项办完。',
                '事情多，更要有次序。',
                '今天先顾眼前。',
                '今天先把最要紧的排在前头。',
                '事情虽多，先把一件一件理出来。',
            ],
            supporting: [
                '先做一项，再看下一项。',
                '有头有尾，比赶得快要紧。',
                '最急的先办，别的慢慢来。',
                '清单长一些也不要紧。',
                '先把前头两三件分出来。',
                '一件落稳了，再挪下一件。',
            ],
        },
        light_day: {
            withName: [
                '{name}，今天不算忙。',
                '{name}，今天空些，也好。',
                '{name}，照常写几句就行。',
                '{name}，今天可以从容些。',
                '{name}，今天页上空些，也清静。',
                '{name}，今天慢慢来就行。',
            ],
            withoutName: [
                '今天不算忙。',
                '今天空些，也好。',
                '照常写几句就行。',
                '今天可以从容些。',
                '今天页上空些，也清静。',
                '今天慢慢来就行。',
            ],
            supporting: [
                '零碎事顺手收一收。',
                '今天适合把事情做整齐些。',
                '能静下来就很好。',
                '不忙的时候，也要照常过。',
                '有空就把零碎事归一归。',
                '页上空一点，也没什么不好。',
            ],
        },
        focused_day: {
            withName: [
                '{name}，今天已经做了不少。',
                '{name}，先歇一会儿，再往下看。',
                '{name}，这一阵做得很实在。',
                '{name}，手头先停一下。',
                '{name}，今天手头已有眉目。',
                '{name}，先把这一段记下来。',
            ],
            withoutName: [
                '今天已经做了不少。',
                '先歇一会儿，再往下看。',
                '这一阵做得很实在。',
                '手头先停一下。',
                '今天手头已有眉目。',
                '先把这一段记下来。',
            ],
            supporting: [
                '做过的事写下来，心里更有数。',
                '停一停，思路也能清一清。',
                '这一段已经不短了。',
                '先歇口气，再接着做。',
                '记一记进展，后面更好往下做。',
                '先活动一下，再回来也不迟。',
            ],
        },
        evening_wrap: {
            withName: [
                '晚上好，{name}。今天辛苦了。',
                '晚上好，{name}。写几句就收笔。',
                '{name}，今天先记到这里。',
                '{name}，今天也该收一收了。',
                '{name}，天色晚了，先记几句。',
                '晚上好，{name}。今天写到这里也好。',
            ],
            withoutName: [
                '晚上好。今天辛苦了。',
                '晚上好。写几句就收笔。',
                '今天先记到这里。',
                '今天也该收一收了。',
                '天色晚了，先记几句。',
                '晚上好。今天写到这里也好。',
            ],
            supporting: [
                '写短一点也不要紧。',
                '明天的事，明天再说。',
                '记下来，就算交代过今天。',
                '先收尾，再休息。',
                '写几句，心里也算有个底。',
                '先把这一页收好。',
            ],
        },
        late_night: {
            withName: [
                '夜深了，{name}。早点休息。',
                '{name}，已经很晚了。',
                '夜里了，{name}。今天先写到这里。',
                '{name}，该收笔了。',
                '{name}，钟点不早了。',
                '夜深了，{name}。这一页先收到这里。',
            ],
            withoutName: [
                '夜深了。早点休息。',
                '已经很晚了。',
                '夜里了。今天先写到这里。',
                '该收笔了。',
                '钟点不早了。',
                '夜深了。这一页先收到这里。',
            ],
            supporting: [
                '差不多就歇下吧。',
                '明天再翻这一页也不迟。',
                '今天写到这里就好。',
                '夜里不必坐太久。',
                '写到这里，合上也可以了。',
                '夜深了，先歇下吧。',
            ],
        },
    },
    light: {
        day_open: {
            withName: [
                '早上好，{name}。今天先写一笔。',
                '早上好，{name}。先把眼前的小事做好。',
                '今天开始了，{name}。照常往下过。',
                '早上好，{name}。先把桌前收一收。',
                '早上好，{name}。今天照旧慢慢来。',
                '{name}，新的一天到了，先把第一件事办了。',
            ],
            withoutName: [
                '早上好。今天先写一笔。',
                '早上好。先把眼前的小事做好。',
                '今天开始了。照常往下过。',
                '早上好。先把桌前收一收。',
                '早上好。今天照旧慢慢来。',
                '新的一天到了，先把第一件事办了。',
            ],
            supporting: [
                '先动一动手，后面就顺了。',
                '事情不必一下做满。',
                '今天照旧，不必着急。',
                '先把开头写出来。',
                '先把桌前收一收，再往下做。',
                '有了开头，今天就不乱。',
            ],
        },
        afternoon_steady: {
            withName: [
                '下午好，{name}。接着手头这点往下做。',
                '{name}，午后轻快些，慢慢推进就行。',
                '下午了，{name}。先完成眼前一小件。',
                '{name}，这一天过半了，照旧就好。',
                '下午好，{name}。顺手把小事划掉几项。',
                '{name}，午后清清爽爽，继续往下写。',
            ],
            withoutName: [
                '下午好。接着手头这点往下做。',
                '午后轻快些，慢慢推进就行。',
                '下午了。先完成眼前一小件。',
                '这一天过半了，照旧就好。',
                '下午好。顺手把小事划掉几项。',
                '午后清清爽爽，继续往下写。',
            ],
            supporting: [
                '先伸伸懒腰，再做下一件。',
                '不必一下做满，稳一点就行。',
                '挑一件顺眼的先开头。',
                '后半天慢慢理，来得及。',
                '喝口温水，继续保持步子。',
                '顺手记下完成的事。',
            ],
        },
        busy_day: {
            withName: [
                '{name}，今天事情多，先办最先这一件。',
                '{name}，先把手边这项落定。',
                '{name}，排得满，就更要有次序。',
                '{name}，今天别把摊子一下铺开。',
                '{name}，今天先把最紧的那一件办妥。',
                '{name}，事情多，先别忙着一齐展开。',
            ],
            withoutName: [
                '今天事情多，先办最先这一件。',
                '先把手边这项落定。',
                '排得满，就更要有次序。',
                '今天别把摊子一下铺开。',
                '今天先把最紧的那一件办妥。',
                '事情多，先别忙着一齐展开。',
            ],
            supporting: [
                '一项一项办，反而快些。',
                '先做成一件，心里就定了。',
                '别总盯着清单，先顾眼前。',
                '今天先把手边的办妥。',
                '先把一件做成，后面就好办。',
                '照着次序来，反而省事。',
            ],
        },
        light_day: {
            withName: [
                '{name}，今天轻些，照常过就好。',
                '{name}，今天事不多，记几句便够了。',
                '{name}，今天空些，也算清静。',
                '{name}，今天可以慢一点。',
                '{name}，今天页上松快些，也挺好。',
                '{name}，今天留得出空，正好慢慢记。',
            ],
            withoutName: [
                '今天轻些，照常过就好。',
                '今天事不多，记几句便够了。',
                '今天空些，也算清静。',
                '今天可以慢一点。',
                '今天页上松快些，也挺好。',
                '今天留得出空，正好慢慢记。',
            ],
            supporting: [
                '空一点的时候，顺手收一收杂事。',
                '不忙也很好，照样过这一日。',
                '写上几句，页上就不显空了。',
                '今天适合把事情做得清爽些。',
                '空一点，也算留了余地。',
                '慢一点，不碍事。',
            ],
        },
        focused_day: {
            withName: [
                '{name}，今天已有些进展，先歇一歇。',
                '{name}，这一阵做得不错，先缓口气。',
                '{name}，手头先停一下也好。',
                '{name}，写到这里，先活动活动。',
                '{name}，今天已经写下不少。',
                '{name}，先停一停，喝口水也好。',
            ],
            withoutName: [
                '今天已有些进展，先歇一歇。',
                '这一阵做得不错，先缓口气。',
                '手头先停一下也好。',
                '写到这里，先活动活动。',
                '今天已经写下不少。',
                '先停一停，喝口水也好。',
            ],
            supporting: [
                '先把这一段记下，再看下一段。',
                '歇一会儿，后面更有精神。',
                '做得稳的时候，更要留点空。',
                '先坐直身子，再接着写。',
                '记一记这一阵，心里更踏实。',
                '先歇一下，再往下写。',
            ],
        },
        evening_wrap: {
            withName: [
                '晚上好，{name}。今天先写到这里。',
                '晚上好，{name}。记几句就好。',
                '{name}，这一天也快到头了。',
                '{name}，今天先不求写满。',
                '{name}，天色晚了，记几句就好。',
                '晚上好，{name}。这一天先写到这儿。',
            ],
            withoutName: [
                '晚上好。今天先写到这里。',
                '晚上好。记几句就好。',
                '这一天也快到头了。',
                '今天先不求写满。',
                '天色晚了，记几句就好。',
                '晚上好。这一天先写到这儿。',
            ],
            supporting: [
                '写下几句，就算有了收尾。',
                '没来得及写完的，明天再补。',
                '先把今天记下，再去休息。',
                '短一点，也够了。',
                '写到这儿，今天也算有个交代。',
                '不必写长，记下就行。',
            ],
        },
        late_night: {
            withName: [
                '夜深了，{name}。写完就歇吧。',
                '{name}，已经很晚了，早些休息。',
                '夜里了，{name}。今天先收到这里。',
                '{name}，这一页留到明天也行。',
                '{name}，钟点晚了，今天先到这儿。',
                '夜深了，{name}。写两句就收笔。',
            ],
            withoutName: [
                '夜深了。写完就歇吧。',
                '已经很晚了，早些休息。',
                '夜里了。今天先收到这里。',
                '这一页留到明天也行。',
                '钟点晚了，今天先到这儿。',
                '夜深了。写两句就收笔。',
            ],
            supporting: [
                '先收笔，明天再写。',
                '夜里不必多坐。',
                '差不多就歇下吧。',
                '今天到这里，也就够了。',
                '写两句，今晚就收笔。',
                '剩下的事，留到明早再看。',
            ],
        },
    },
};

const getCompanionTone = (settings?: AppSettings): AppSettings['companion']['tone'] => {
    const rawTone = settings?.companion?.tone;
    if (rawTone && Object.prototype.hasOwnProperty.call(COMPANION_COPY, rawTone)) {
        return rawTone;
    }
    return 'gentle';
};

const getResolvedCompanionName = (username: string, settings?: AppSettings): string => {
    if (settings?.companion?.useCustomName && settings.companion.customName?.trim()) {
        return settings.companion.customName.trim();
    }
    return username?.trim() || '你';
};

const shouldMentionName = (settings: AppSettings | undefined, scene: CompanionScene): boolean => {
    const usage = settings?.companion?.nameUsage || 'balanced';

    if (usage === 'always') return true;
    if (usage === 'minimal') return false;

    return scene === 'busy_day' || scene === 'focused_day' || scene === 'late_night';
};

const buildCopySeed = (
    now: Date,
    scene: CompanionScene,
    tone: AppSettings['companion']['tone'],
    plannedCount: number,
    focusMinutes: number,
) => {
    const daySeed = dayjs(now).startOf('day').diff(dayjs(now).startOf('year'), 'day');
    const sceneSeed = [...scene].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    const toneSeed = [...tone].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    const focusBucket = Math.floor(focusMinutes / 15);

    return (now.getFullYear() * 37) + (daySeed * 17) + (now.getHours() * 13) + (plannedCount * 7) + (focusBucket * 5) + sceneSeed + toneSeed;
};

const pickCopy = (options: string[], seed: number): string => {
    const index = Math.abs(seed) % options.length;
    return options[index] || options[0] || '';
};

const resolveCompanionScene = (
    settings: AppSettings | undefined,
    context: CompanionGreetingContext,
): CompanionScene => {
    const now = context.now ?? new Date();
    const plannedCount = Math.max(0, context.plannedCount ?? 0);
    const focusMinutes = Math.max(0, context.focusMinutes ?? 0);
    const hour = now.getHours();
    const dayStartHour = normalizeDayStartHour(settings?.schedule?.dayStartHour);
    const lateNightEndHour = dayStartHour > 0 ? dayStartHour : 5;

    if ((settings?.companion?.lateNightCare ?? true) && (hour >= 22 || hour < lateNightEndHour)) {
        return 'late_night';
    }
    if (hour >= 18) {
        return 'evening_wrap';
    }
    if ((settings?.companion?.focusCare ?? true) && focusMinutes >= 45) {
        return 'focused_day';
    }
    if (plannedCount >= 4) {
        return 'busy_day';
    }
    if (plannedCount === 0 && focusMinutes === 0) {
        return 'light_day';
    }
    if (hour < lateNightEndHour) {
        return 'light_day';
    }
    if (hour >= 12) {
        return 'afternoon_steady';
    }
    return 'day_open';
};

const interpolateCompanionText = (template: string, name: string): string => {
    return template.replaceAll('{name}', name);
};

export const getGreeting = (
    username: string = '用户',
    settings?: AppSettings,
    context: CompanionGreetingContext = {},
) => {
    return getGreetingMessage(username, settings, context).greeting;
};

export const formatTimeRange = (start: string, end: string, settings?: AppSettings): string => {
    return `${formatTime(start, settings)}-${formatTime(end, settings)}`;
};

export const getGreetingMessage = (
    username: string = '用户',
    settings?: AppSettings,
    context: CompanionGreetingContext = {},
): CompanionGreetingResult => {
    const now = context.now ?? new Date();
    const plannedCount = Math.max(0, context.plannedCount ?? 0);
    const focusMinutes = Math.max(0, context.focusMinutes ?? 0);
    const scene = resolveCompanionScene(settings, { ...context, now, plannedCount, focusMinutes });
    const tone = getCompanionTone(settings);
    const copy = (COMPANION_COPY[tone] ?? COMPANION_COPY.gentle)[scene];
    const name = getResolvedCompanionName(username, settings);
    const mentionName = shouldMentionName(settings, scene);
    const baseSeed = buildCopySeed(now, scene, tone, plannedCount, focusMinutes);

    const greetingTemplate = pickCopy(
        mentionName ? copy.withName : copy.withoutName,
        baseSeed,
    );
    const supportingTemplate = pickCopy(copy.supporting, baseSeed + 11);

    return {
        greeting: interpolateCompanionText(greetingTemplate, name),
        supportingText: interpolateCompanionText(supportingTemplate, name),
        iconName: COMPANION_SCENE_ICON_NAMES[scene],
        scene,
    };
};

export const formatDuration = (minutes: number): { value: string; unit: 'min' | 'h' } => {
    const safe = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0));
    if (safe < 60) return { value: String(safe), unit: 'min' };
    if (safe === 60) return { value: '1', unit: 'h' };

    const hours = Math.floor(safe / 60);
    const mins = safe % 60;
    if (mins === 0) return { value: String(hours), unit: 'h' };
    return { value: `${hours}h ${mins}`, unit: 'min' };
};

export const calculateDuration = (startTime: string, endTime: string): number => {
    const parsedStart = parseHourMinute(startTime, { allow24: true });
    const parsedEnd = parseHourMinute(endTime, { allow24: true });
    if (!parsedStart || !parsedEnd) {
        return 0;
    }
    const start = parsedStart.totalMinutes;
    let end = parsedEnd.totalMinutes;
    if (end < start) end += 24 * 60;
    return end - start;
};

const intervalsOverlap = (
    startA: number,
    endA: number,
    startB: number,
    endB: number,
): boolean => startA < endB && endA > startB;

export const checkTimeConflict = <T extends { startTime: string; endTime: string }>(
    startTime: string,
    endTime: string,
    existingLogs: T[]
): T[] => {
    const parsedStart = parseHourMinute(startTime, { allow24: false });
    const parsedEnd = parseHourMinute(endTime, { allow24: true });
    if (!parsedStart || !parsedEnd) {
        return [];
    }
    const MINUTES_PER_DAY = 24 * 60;
    const start = parsedStart.totalMinutes;
    let end = parsedEnd.totalMinutes;
    if (end === start) {
        return [];
    }
    if (end < start) end += MINUTES_PER_DAY;

    return existingLogs.filter((log) => {
        const parsedLogStart = parseHourMinute(log.startTime, { allow24: false });
        const parsedLogEnd = parseHourMinute(log.endTime, { allow24: true });
        if (!parsedLogStart || !parsedLogEnd) {
            return false;
        }
        const ls = parsedLogStart.totalMinutes;
        let le = parsedLogEnd.totalMinutes;
        if (le === ls) {
            return false;
        }
        if (le < ls) le += MINUTES_PER_DAY;
        return (
            intervalsOverlap(start, end, ls, le)
            || intervalsOverlap(start, end, ls + MINUTES_PER_DAY, le + MINUTES_PER_DAY)
            || intervalsOverlap(start + MINUTES_PER_DAY, end + MINUTES_PER_DAY, ls, le)
        );
    });
};

export const formatWeekday = (input: DateInput): string => {
    const date = parseStrictDateInput(input);
    if (!date) return '';
    const map = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return map[date.day()] || '';
};
