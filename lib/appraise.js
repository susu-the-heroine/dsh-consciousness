/**
 * appraise.js —— 情绪判定：四路合议
 *
 * 为什么不用单句：
 *   「行」在我干得好时是同意，在我干砸时是冷脸。单句永远分不出来。
 *
 * 四路信号：
 *   L 字面：脏话、祈使、反问、感谢、催、短应答
 *   S 结构：句长骤降、连续短句、重复同一句
 *   F 事由：我上一轮答应的事交没交（事实，不靠文字猜）
 *   B 基线：此人平时的句长与脏话频率，算偏离度，不算绝对值
 *
 * 输出：{ bucket, intensity, confidence, votes, reasons }
 *   置信 = 一致票数 / 有效票数；低于 0.7 只许更新 mix，不许动八维
 *
 * 本文件只做判定，不写盘、不改状态、不 import 别处。可以在沙箱里随便跑。
 */

const ME_BAD = /(崩|丢|坏|忘|挂|错|删|慢|没做到|搞砸|抱歉|是我|没过|没通过|漏了|没找到|失败|报错)/

const RE = {
  swear: /(他吗|他妈|操|傻逼|滚|闭嘴|破玩意儿|烦死|别给我|少来|别再|妈的|艹|叼|你妈|草泥马|草你妈|操你妈|你他妈)/,
  urge: /(快|赶紧|现在(?:就|马上|去|来|给|要|能|做|弄)|马上|别拖|说了几遍|怎么还没|到底|还有多久|说好的时间|等半天|什么时候能好|急死|准话|没动静|八百遍|还要等|动静)/,
  ask: /[?？]|(吗|呢|怎么|为啥|为什么|哪个|多少|能不能|要不要|有没有|啥)/,
  thanks: /(谢|辛苦|抱|别急|慢慢来|我在|等你(?:回来|吃饭|下班|忙完|一起)|记得|别怕|没事|你来|我来|留着|热水|早点|歇着|不着急|别硬撑|冷不冷|还疼|一口|都在|陪着|别太累|累不累|守着|注意身体|一个人扛|需要我|跟你一起|留了饭|有我在|陪你)/,
  push: /(不够|为什么不做|做不到|不认同|太差|不行|没到位|差点意思|搞什么|有脸|人干的事|扯这些|服了|糊弄|听不见|做不好|办不好|浪费我时间|又来了|拿这些|又崩|又挂)/,
  // 不带脏字的责备：第二人称 + 反问/终止式祈使
  blame: /(你是不是|你能不能|你会不会|你听不懂|你懂不懂|你这叫|你行不行|老是|又忘|说过几遍|我忍你|别念了|行了别|再说一遍|不想听|别解释了|闭嘴|这么简单|丢人|一样样)/,
  // 失望/放弃
  dejected: /(算了|随你|无所谓|习惯了|都一样|不指望|没人管|没人问|我多余|说了也没用|自己扛|懂我|你厉害|哭了呗|早知|白干|没指望|不重要|你忙你|都是泪|反正也|有用吗|不该问|你说了算|算什么|我就知道|早就知道)/,
  low: /(累|没劲|撑不住|不想干|心累|白费|想哭|扛不动|没动力|不想说|爱怎样|没意思|干不动|提不起|又要重来|白搭|没力气|转不动|烦了|想躺|没心思|没精神|就这样吧|不写了)/,
  anxious: /(怎么办|会不会|万一|靠谱吗|没底|有点慌|心里发慌|有点怕|紧张|别出错|来不及|担心|不敢|丢|重装|吓我|确定没|手心|再确认|发不出去|坑吧|你确定|别骗我|再想想|发毛|心里没谱)|(会|要|别).{0,3}(崩|炸|挂)/,
  happy: /(太好了|哈哈|成了|漂亮|好看|不错|666|爽|牛|稳了|好使|笑死|真好|好起来|真棒|舒服|终于|厉害|赚了|发版|成了成|舒服了)/,
  // 处境：没有情绪词，但事摆在那儿
  plight: /(又崩|崩了|没成|白干|图啥|值不值|忙一天|睡不着|失眠|又坏了|又挂了|白忙)/,
  repeat: /(.)\1{2,}|(不对|不行|错了|又|别){2,}/,
  curious: /(怎么弄|什么意思|讲讲|说说|还有呢|哪来|干嘛|凭什么|原理|大概多少|能测吗|真的假的|几种|有没有更|为啥|为什么|怎么算|怎么判|知道我想|哪看出来|换个做法|先说结论|怎么实现|怎么用|哪弄的|几个档|再细点|举个例子|能不能换个|换个写法)/,
  declared: /(我(现在|今天|有点|挺|很|最近)?[^你]{0,4}(生气|难过|不开心|失望|焦虑|心情不好|心情差|高兴不起来|气头上|烦|慌|累|不好受|不太开心|别惹我|心情差))/,
  short: /^(嗯|行|好|知道了|收到|可以|去吧|继续|就这样|明白|行吧|嗯嗯|ok|对|是|等你有空|那就这样)$/i,
}

// 问句：句尾带问号，或带疑问词。命中就按好奇——人问话时不是在生气
const isQuestion = (s) => {
  const x = String(s || '')
  if (/[?？]\s*$/.test(x)) return true
  if (/(吗|呢|么$|如何|怎么|咋|为什么|为啥|哪个|哪儿|哪里|还是.{0,8}还是|能不能|要不要|有没有|是否|多少|几种|凭什么)\s*$/.test(x)) return true
  return /(如何|为什么|为啥|怎么|咋|几个|多少|还是.{0,8}还是|能不能|要不要|有没有|是否)/.test(x)
}

// 祈使：开头就是动词，且不是问句
const isImperative = (s) => {
  const x = String(s || '').trim()
  if (/吧$/.test(x) && x.length <= 6) return false   // 「做吧」「去吧」是同意，不是催
  if (/^(重启|重新)/.test(x)) return false   // 「重启了」是陈述
  if (/(给我|都要|我都要|要说明|加一个|改一下|放桌面|截图给我)/.test(x) && !isQuestion(x)) return true
  return /^(给|把|别|先|去|做|写|加|删|改|放|发|换|调|截图|发我|给我|帮|开始|继续)/.test(x) && !isQuestion(x)
}

// 粗档：先判大类，再落到细桶。人自己都常把「不满」和「催」说混，
// 细桶错了不该算全错——所以两层都出，验收看粗档。
const COARSE = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}

const BUCKETS = ['angry', 'displeased', 'urge', 'dejected', 'low', 'collapse', 'anxious', 'calm', 'curious', 'tender', 'happy', 'declared']

const len = (s) => String(s || '').replace(/\s/g, '').length

/**
 * @param {object} o
 * @param {string} o.text        他这一句
 * @param {Array}  [o.turns]     最近若干轮：[{ who:'me'|'him', text, at }]，旧的在前
 * @param {object} [o.facts]     { promised:[], delivered:[] } 我答应过什么、交了什么
 * @param {object} [o.baseline]  { avgLen, swearRate }
 */
export function appraise({ text = '', turns = [], facts = null, baseline = null, _shallow = false } = {}) {
  // 长句：先切句，末尾那句往往才是真意思
  if (!_shallow && String(text).length > 25) {
    const parts = String(text).split(/[，。！？、；,;!?]/).map((x) => x.trim()).filter(Boolean)
    if (parts.length >= 2) {
      const tail = parts[parts.length - 1]
      // 末尾那句本身带明确情绪/祈使才算数，光有问号不算
      const strong = /(太|很|挺|不是|别|给我|改|删|加|发|要|崩|挂|假|难看|有问题|不满意|别忘)/.test(tail)
      if (strong) {
        const tr = appraise({ text: tail, turns, facts, baseline, _shallow: true })
        if (tr.bucket !== 'calm') return { ...tr, why2: '长句末尾那句才是真意思', tail }
      }
    }
  }
  const c = String(text)
  const bare = c.trim()
  const votes = []
  const reasons = []

  const lastHim = [...turns].reverse().find((t) => t && t.who === 'him')

  // ---- L 字面
  let l = null

  // 先说人：这句是在说他自己，还是在说我
  // 2026-12-26：「我觉得要解决的不单单是这个…」以前被当自陈，直接判 low/sad；
  // 「我觉得/我感觉」后面不一定在说自己，必须带自我状态词才算。
  const isSelfTalk = /(我感觉自己|我这人|我不行|我没用|我(现在|今天|有点|挺|很|最近)?(?:累|难受|撑不住|扛不住|不行了|崩了|慌|怕|紧张|没底|心情不好|心情差|不好受|不想干|没动力|没精神|提不起|想哭))/.test(c) || /^我[^你]{0,6}(不行|没用|差|笨|废)/.test(c)
  const isAboutMe = /(你|您)/.test(c)   // 只要整句出现第二人称，就是在说我，不算自陈
  if (isSelfTalk && !isAboutMe) {
    l = /(顶不住|扛不住|撑不住|不行了|崩)/.test(c) ? 'collapse' : /(不行|没用|差劲|废|笨|丢人)/.test(c) ? 'dejected' : /(慌|怕|紧张|没底|担心)/.test(c) ? 'anxious' : 'low'
    reasons.push('他在说自己，不是在说我')
    votes.push({ src: 'L', b: l })
    const sSelf = { src: 'S', b: l }
    votes.push(sSelf)
    l = null
  }
  if (/(不是不是|我说的是|我说的|不是这个|弄错了|搞错了|我的意思是另一个)/.test(c) && !RE.swear.test(c)) {
    l = 'displeased'
    reasons.push('在纠正我')
  } else if (RE.happy.test(c) && /(哈哈|笑死|乐死)/.test(c)) {
    l = 'happy'
    reasons.push('在笑，脏字只是口头语')
    votes.push({ src: 'L', b: l }); l = null
  } else if (RE.declared.test(c)) {
    l = /(撑不住|扛不住|不行了|崩溃)/.test(c) ? 'collapse' : /(生气|气头上|烦|不好受)/.test(c) ? 'displeased' : 'declared'
    reasons.push('他在说自己的状态')
  } else if (RE.swear.test(c) && /(爱你|宝贝|谢谢|辛苦了|抱抱)/.test(c)) {
    l = 'tender'
    reasons.push('嘴上带脏字，话是疼人的')
  } else if (RE.swear.test(c)) {
    // 2026-12-04 审计：这里原本是个「两个分支都写 'angry'」的三目——判了等于没判。
    // 留着容易让人以为「短句才判生气」是条真规则。删掉条件，照原行为走。
    l = 'angry'
    reasons.push('有脏字')
  } else if (/^(对|嗯|好|行|是|哦|啊|哈){2,}[。！!~]*$/.test(bare)) {
    l = 'calm'
    reasons.push('纯重复应答')
  } else if (/(别怕|慢慢来|别硬撑|别一个人扛|早点歇|注意身体|别太累|有我在|陪你)/.test(c)) {
    l = 'tender'
    reasons.push('关心的话')
  } else if (/(别拖|快点|赶紧|马上|还有多久|等半天|急死|抓紧)/.test(c) && !/别急/.test(c)) {
    l = 'urge'
    reasons.push('在催')
  } else if (/(怎么办|靠谱吗|你确定|会不会崩|会不会挂|会不会出问题|心里没底|有点慌|担心|万一)/.test(c) && !/(不怕|别怕|不慌)/.test(c)) {
    l = 'anxious'
    reasons.push('在担心')
  } else if (RE.blame.test(c) && !/(别急|别怕|别硬撑|别一个人|慢慢来)/.test(c)) {
    l = /(我忍你|闭嘴|别念了)/.test(c) ? 'angry' : 'displeased'
    reasons.push('在质问我')
  } else if (RE.push.test(c) && !/舒服/.test(c)) {
    l = 'displeased'
    reasons.push('直接说做得不行')
  } else if (/(顶不住|扛不住|撑不住|眼泪快下来|快崩了)/.test(c)) {
    l = 'collapse'
    reasons.push('扛不住了')
  } else if (/(我不想干|我不想弄|我不想做|我不想说|不想理|不想管|没动力|白费劲|爱怎样|太累了|太困了|太难受)/.test(c)) {
    l = /(太累|太困|没动力)/.test(c) ? 'low' : 'dejected'
    reasons.push('往下沉的话')
  } else if (/^太(累|困|难受|疼|饿)/.test(bare)) {
    l = 'low'
    reasons.push('太累了')
  } else if (/^太[^，。]{1,4}(了|啦)/.test(bare) && !/(好|棒|漂亮|好看|舒服|爽|开心|高兴|厉害|牛)/.test(bare)) {
    l = 'displeased'
    reasons.push('嫌不对')
  } else if (/^太[^，。]{1,4}(了|啦)/.test(bare)) {
    l = 'happy'
    reasons.push('太…了，是正向')
  } else if (/(你|您).{0,4}(仔细|认真|再看|看看|瞅瞅|想想)/.test(c)) {
    l = 'displeased'
    reasons.push('在点我')
  } else if (/(但是|可是|不过|然而)/.test(c) && /(没了|没了|重叠|不对|不行|差|少|假|看不懂|有问题|没反应|没看到)/.test(c)) {
    l = 'displeased'
    reasons.push('先肯定后来一句转折，是在提问题')
  } else if (/(我们差的是|差的是|问题在)/.test(c)) {
    l = 'displeased'
    reasons.push('在指出差在哪')
  } else if (/(能不能|可不可以|能不能别|麻烦你?).{0,6}(测|改|更新|加|删|修|弄|做|写|放|发|换)/.test(c)) {
    l = 'urge'
    reasons.push('在让我动手')
  } else if (/(你继续|前面的搞|我也要|都要)/.test(c)) {
    l = 'urge'
    reasons.push('在派活')
  } else if (/(还是)/.test(c) && !/[?？]/.test(c) && len(c) <= 20 && !/(差点什么|黑屏|没通|看不到|卡了|不存在)/.test(c)) {
    l = 'curious'
    reasons.push('在让我选')
  } else if (/(没反应|没动静|打不开|显示不出|报错|闪退|崩了|不显示)/.test(c)) {
    l = 'displeased'
    reasons.push('在报故障')
  } else if (/(为什么|怎么|咋).{0,8}(没|不|又|还要)/.test(c)) {
    l = 'displeased'
    reasons.push('在抱怨，不是在问')
  } else if ((/(太|很|挺)?(简易|假|差劲|烂|丑|难看)|(有问题(?!要问)|没必要|不是这个|我的意思是不)|((我觉得|我感觉|我认为).{0,8}(有问题|不对|不行|太))/.test(c)) && !/(你怎么想|你觉得|怎么|为什么|吗|呢)/.test(c) && !/(吗|呢)\s*[。！!]?\s*$/.test(c)) {
    l = 'displeased'
    reasons.push('在挑毛病')
  } else if (/(差点什么|没有那些|没什么专业|没有专业)/.test(c)) {
    l = 'displeased'
    reasons.push('在说缺了点什么')
  } else if (/(会不会|万一|有点慌|没底|担心|怕)/.test(c) && !/(不怕|别怕|不慌)/.test(c)) {
    l = 'anxious'
    reasons.push('在担心')
  } else if (/^(你|您).{0,5}(卡|崩|挂|忘|弄错|把.{0,4}(弄|搞))/.test(c)) {
    l = 'displeased'
    reasons.push('在指我出岔子')
  } else if (/(先说|说全|火速|自检|一次性)/.test(c)) {
    l = 'urge'
    reasons.push('在派活')
  } else if (/(看不到|没看到|不明显|没变化|有点少|不显示|赖你|吃没了|不存在|黑屏|怪怪的|显示错误|没有背景|卡了|一卡一卡|不如以前|没反应|打不开|闪退|不对|不一样|漏了|搞砸|又错了)/.test(c)) {
    l = 'displeased'
    reasons.push('在说哪里不对劲')
  } else if (/(找不到|记不住|忘了|忘掉).{0,8}(吗|呢|、)/.test(c)) {
    l = 'anxious'
    reasons.push('怕找不回来')
  } else if (/(是不是|会不会|能否|会不|要会不会).{0,10}(打乱|影响|太少|崩|坏|丢|没了|出问题|卡)|会.{0,12}(打乱|影响|崩|坏|丢|出问题|卡).{0,4}吗/.test(c)) {
    l = 'anxious'
    reasons.push('在担心结果被弄坏')
  } else if (/(我认为|我觉得|我感觉).{0,12}(问题|不对|不行|差)/.test(c)) {
    l = 'displeased'
    reasons.push('在提问题')
  } else if (/(有点|感觉|太).{0,8}(太大|太大|太小|劣质|粗糙|糊|模糊|难看|丑|假)/.test(c)) {
    l = 'displeased'
    reasons.push('在嫌做得糙')
  } else if (/(不要.{0,8}啊|根本没有|哪来的|凭什么给)/.test(c)) {
    l = 'displeased'
    reasons.push('在拦我')
  } else if (/^不是[^，。！？]{0,10}(，|,| )/.test(c)) {
    l = 'displeased'
    reasons.push('开口就否，是在纠正')
  } else if (/不见了|找不到了/.test(c)) {
    l = 'anxious'
    reasons.push('东西不见了，在慌')
  } else if (/(?<!是)不是[^，。！？]{1,14}(是|而是|应该是)/.test(c) && !/[?？]\s*$/.test(c)) {
    l = 'displeased'
    reasons.push('在纠正我：不是那样，是这样')
  } else if (/(我不认同|我不喜欢|我不要|我不接受|凭什么|不是.{1,10}(而是|是要|是做))/.test(c) && !/[?？]\s*$/.test(c)) {
    l = 'displeased'
    reasons.push('在否掉我的做法')
  } else if (/(我想要|我要的是|我想做成|我认为|我觉得|我感觉).{0,12}(做|改|加|抠|放|换成|变成|颜色|粒子|动画|声音)/.test(c) && !/[?？]\s*$/.test(c)) {
    l = 'urge'
    reasons.push('在说自己想要什么样的')
  } else if (/(什么|啥|哪个|哪|几种)/.test(c) && !/(没|不|别|没反应)/.test(c) && len(c) <= 14) {
    l = 'curious'
    reasons.push('在问具体是什么')
  } else if (/(是不是|对吧|是吧|行不行|对不对)/.test(c)
    // 2026-12-04 审计：「你是不是傻」被这条判成「在求确认」，一路 curious。
    // 求确认只认「是问句的形状」——带骂词/贬词的先交给下面的 blame 那条。
    && !/(是不是|对吧|是吧).{0,6}(傻|笨|蠢|瞎|废|装|骗|玩|糊弄)/.test(c)) {
    l = 'curious'
    reasons.push('在求确认')
  } else if (isQuestion(bare)) {
    l = 'curious'
    reasons.push('在问')
  } else if (/(不是不是|我说的是|我说的|不是这个|弄错了|搞错了)/.test(c)) {
    l = 'displeased'
    reasons.push('在纠正我')
  } else if (
    // 2026-12-27：派活/提要求的口语（发我、给份、也要改、先做、找个新名字、来你输吧、今天要完善…）
    // 之前落到 isImperative 的非急迫分支，被记成 calm；统一归 urge 行为桶（强度 0，不点燃）。
    !/[?？]/.test(c) && !/(怎么|如何|为什么|为啥|哪来的)/.test(c) &&
    /(?:给我|发我|给份|发一份|来一份|来一个|换个|换一个|改个|取个|加一个|先做|先给|先发|先改|先把|也要|都要|还得|需要|要做到|完善|美化|优化|调整|梳理|整理|调一下|加上|连起来|补齐|更新一下|模仿|复刻|你可以自己|自己去|不仅限于|你要有|来(?:你|我)?(?:输|做|搞|写|试|看)|(?:还有|剩下)(?:什么|啥|哪).{0,4}(?:没做|要做|没弄|没改))/.test(c)
  ) {
    l = 'urge'
    reasons.push('在派活/提要求（行为桶）')
  } else if (/(能否|可不可以).{0,8}(让|给|把).{0,10}(好看|改|加|做|变成|显示|有|更)/.test(c)) {
    l = 'urge'
    reasons.push('在提要求（行为桶）')
  } else if (isImperative(bare)) {
    const hurry = /(快点|马上|赶紧|现在|急|快些|还有多久|还要多久|还没好|怎么还没|快来|速度|抓紧)/.test(c)
    // 2026-12-27：派活也是 urge 行为桶；judgeEmotion 会保留桶、强度 0，不点燃情绪。
    // 以前一半派活标成 calm，真人金标里 45 条 urge 因此细档判错。
    l = 'urge'
    reasons.push(hurry ? '在催，带急' : '在交代任务（行为桶，不点燃）')
  } else if (/(万一|会不会|是不是要|要不要).{0,6}(不行|崩|挂|炸|完)/.test(c)) {
    l = 'anxious'
    reasons.push('在担心出事')
  } else if (RE.push.test(c)) {
    l = 'displeased'
    reasons.push('直接说做得不行')
  } else if (RE.blame.test(c)) {
    l = /(我忍你|闭嘴|别念了)/.test(c) ? 'angry' : 'displeased'
    reasons.push('在质问我')
  } else if (RE.urge.test(c)) {
    l = 'urge'
    reasons.push('在催')
  } else if (RE.thanks.test(c)) {
    l = 'tender'
    reasons.push('关心的话')
  } else if (RE.anxious.test(c)) {
    l = 'anxious'
    reasons.push('怕出事')
  } else if (RE.happy.test(c)) {
    l = 'happy'
    reasons.push('明显的正向词')
  } else if (RE.curious.test(c)) {
    l = 'curious'
    reasons.push('在问')
  } else if (RE.dejected.test(c)) {
    l = 'dejected'
    reasons.push('在放弃')
  } else if (RE.plight.test(c)) {
    l = 'low'
    reasons.push('事不顺，没情绪词也沉')
  } else if (RE.repeat.test(c)) {
    l = 'anxious'
    reasons.push('连着重复，急了')
  } else if (RE.low.test(c)) {
    l = /(撑不住|扛不动|想哭)/.test(c) ? 'collapse' : 'low'
    reasons.push('往下沉的话')
  } else if (RE.short.test(bare)) {
    // 短应答不单独投「平静」——交给 S 结构路按我上一句定
    const lastMeTxt = [...turns].reverse().find((t) => t && t.who === 'me')
    const bad = lastMeTxt && ME_BAD.test(String(lastMeTxt.text || ''))
    if (!bad) l = 'calm'
  }
  if (l) votes.push({ src: 'L', b: l })

  // ---- S 结构：句长骤降 / 连续短句 / 我上一句是不是搞砸了
  let s = null
  const lastMe = [...turns].reverse().find((t) => t && t.who === 'me')
  const meBad = lastMe && ME_BAD.test(String(lastMe.text || ''))
  if (len(c) <= 3 && RE.short.test(bare)) {
    const prevHimLen = lastHim ? len(lastHim.text) : null
    if (meBad) { s = 'displeased'; reasons.push('我上一句认了错，他只回两个字') }
    else if (prevHimLen && prevHimLen > 8) { s = 'displeased'; reasons.push('从长句掉成两个字') }
    else s = 'calm'
  } else if (meBad && len(c) <= 8 && RE.ask.test(c)) {
    s = 'displeased'
    reasons.push('我搞砸了，他这一问是追问')
  }
  if (s) votes.push({ src: 'S', b: s })


  // ---- F 事由：答应了没交 / 我夸过口
  let f = null
  const meSaid = [...turns].reverse().find((t) => t && t.who === 'me')
  const promised = meSaid && /(保证|一定|肯定|没问题|十分钟|马上|这就)/.test(String(meSaid.text || ''))
  if (promised && /(真的假的|确定|你确定|别骗我|靠谱)/.test(c)) {
    f = 'anxious'
    reasons.push('我夸了海口，他不信')
  }
  if (facts && Array.isArray(facts.promised) && facts.promised.length) {
    const missing = facts.promised.length - (Array.isArray(facts.delivered) ? facts.delivered.length : 0)
    if (missing > 0) {
      if (RE.short.test(bare) || len(c) <= 8) { f = 'displeased'; reasons.push('我答应的事没交，他只回很短一句') }
      else if (RE.push.test(c) || RE.urge.test(c)) { f = 'urge'; reasons.push('我答应的事没交，他在催') }
    }
  }
  if (f) votes.push({ src: 'F', b: f })

  // ---- B 基线：偏离度
  let b = null
  if (baseline && Number(baseline.avgLen) > 0) {
    const ratio = len(c) / Number(baseline.avgLen)
    if (ratio < 0.25 && len(c) <= 6) { b = 'displeased'; reasons.push('比他平时短得多') }
    else if (ratio > 2.2) { b = 'urge'; reasons.push('比他平时长得多') }
    else b = null
  }
  if (b) votes.push({ src: 'B', b: b })

  // ---- 合议：F 事由 > S 结构 > B 基线 > L 字面
  const W = { F: 2.8, S: 1.4, B: 1.1, L: 1.0 }
  const count = {}
  for (const v of votes) count[v.b] = (count[v.b] || 0) + (W[v.src] || 1)
  let bucket = 'calm'
  let best = 0
  for (const k of Object.keys(count)) if (count[k] > best) { best = count[k]; bucket = k }
  const totalW = votes.reduce((a, v) => a + (W[v.src] || 1), 0)
  const confidence = totalW ? Math.round((best / totalW) * 100) / 100 : 0.3

  // 自陈句单独一档，不点燃状态
  if (/(我(现在|有点|今天)?[很挺]?(生气|难过|焦虑|不开心|失望|心情不好))|^别惹我/.test(c)) {
    return { bucket: 'declared', klass: 'self', intensity: 0.2, confidence: 0.9, votes, reasons: ['他在说自己的状态，不是在冲我'] }
  }

  const intensity = Math.min(1, Math.round((confidence * (0.4 + Math.min(1, len(c) / 12) * 0.6)) * 100) / 100)

  return { bucket, klass: COARSE[bucket] || 'act', intensity, confidence, votes, reasons: reasons.slice(0, 3) }
}

export { BUCKETS }
