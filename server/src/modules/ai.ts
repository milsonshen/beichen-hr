import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { notFound, requirePerm } from '../lib/util.js';
import { parse } from '../lib/validation.js';

/** 本地规则引擎 v1：确定性、可离线运行、无需外部 API Key。接入真实大模型时可替换本文件实现，前端协议不变。 */
const SKILL_DICT: Array<[string, string[]]> = [
  ['Java', ['java']], ['Go', ['golang', 'go语言', 'go 语言']], ['Node.js', ['node.js', 'nodejs']], ['Python', ['python']], ['TypeScript', ['typescript']], ['JavaScript', ['javascript', 'es6']],
  ['React', ['react']], ['Vue', ['vue']], ['前端工程化', ['工程化', 'webpack', 'vite']], ['性能优化', ['性能优化', '首屏', '懒加载']], ['小程序', ['小程序']], ['数据可视化', ['可视化', 'echarts']],
  ['PostgreSQL', ['postgresql', 'postgres']], ['MySQL', ['mysql']], ['Redis', ['redis']], ['MongoDB', ['mongodb']], ['Kafka', ['kafka']], ['消息队列', ['消息队列', 'rabbitmq', 'rocketmq']],
  ['微服务', ['微服务', 'microservice']], ['高并发', ['高并发', '高可用']], ['分布式', ['分布式', 'distributed']], ['系统设计', ['系统设计', '架构设计']], ['云原生', ['云原生', 'kubernetes', 'k8s', 'docker']],
  ['自动化测试', ['自动化测试', 'selenium', 'pytest', '测试框架', '接口测试']], ['SQL', ['sql']], ['数据分析', ['数据分析', '漏斗分析', 'a/b']], ['Power BI', ['power bi', 'tableau', 'bi 工具']], ['Excel', ['excel', '数据透视', 'vlookup']],
  ['用户研究', ['用户研究', '用户访谈', '可用性测试', '用户调研']], ['需求分析', ['需求分析', '需求调研', '需求澄清']], ['产品规划', ['产品规划', '产品设计', 'prd', '路线图']], ['Figma', ['figma']],
  ['ToB', ['tob', 'to b', '企业服务', '企业级']], ['SaaS', ['saas']], ['HR SaaS', ['hr saas', '人力资源系统', 'ehr', '人事系统']],
  ['招聘', ['招聘', '人才寻访', '猎头', '人才渠道']], ['面试评估', ['面试评估', '结构化面试', '人才盘点']], ['员工关系', ['员工关系', '劳动法', '劳动合同']], ['薪酬绩效', ['薪酬', '绩效管理', '绩效体系']], ['OKR', ['okr']],
  ['AI', ['人工智能', '大模型', 'llm', 'gpt', 'agent', 'rag']], ['RAG', ['rag', '知识库']], ['Agent', ['agent', '智能体']], ['提示词工程', ['提示词', 'prompt']],
  ['项目管理', ['项目管理', 'pmp', '敏捷', 'scrum']], ['商务谈判', ['商务谈判', '渠道拓展', '商务拓展']], ['销售', ['销售', '客户开发', '业绩']], ['会计准则', ['会计准则', '合并报表', '财务核算']], ['税务筹划', ['税务筹划', '税收筹划']],
  ['团队管理', ['团队管理', '带团队', '团队建设']], ['英语', ['英语', 'cet-6', '雅思', '英语流利']],
];

export function extractSkills(text: string): string[] {
  const t = (text || '').toLowerCase();
  const out: string[] = [];
  for (const [canon, aliases] of SKILL_DICT) {
    if (aliases.some((a) => t.includes(a.toLowerCase()))) out.push(canon);
  }
  return out;
}

function extractYearsRequired(text: string): number | null {
  const m = /(\d+)\s*年以上/.exec(text || '');
  if (m) return Number(m[1]);
  const m2 = /(\d+)\s*[-~至到]\s*\d+\s*年/.exec(text || '');
  if (m2) return Number(m2[1]);
  return null;
}

function splitHints(text?: string | null): string[] {
  if (!text) return [];
  return text.split(/\r?\n|[；;]/).map((s) => s.replace(/^[\s•\-*\d.、）)]+/, '').trim()).filter((s) => s.length >= 2).slice(0, 8);
}

interface JdTemplate { match: RegExp; responsibilities: string[]; requirements: string[]; bonus: string[]; }
const JD_TEMPLATES: JdTemplate[] = [
  { match: /前端|web|h5|客户端/i, responsibilities: ['负责公司核心产品 Web 端 / 管理后台的架构设计与功能开发，保障交付质量与进度', '与产品、设计、后端协作，将业务需求转化为稳定、易用、可维护的前端实现', '持续优化前端工程化体系、页面性能与组件复用，提升团队研发效率', '参与技术方案评审与代码审查，沉淀可复用的组件与最佳实践'], requirements: ['本科及以上学历，计算机或相关专业，3 年以上前端开发经验', '扎实的 HTML / CSS / JavaScript / TypeScript 基础，熟悉 React 或 Vue 及其生态', '熟悉前端工程化（Vite / Webpack 等）与常见性能优化手段', '具备良好的沟通协作能力与业务理解力，对用户体验有追求'], bonus: ['有大型 B 端管理系统、低代码平台或设计系统建设经验', '有开源项目、技术博客或前端性能监控实践'] },
  { match: /后端|服务端|java|golang|go开发|node|python开发|架构师/i, responsibilities: ['负责核心业务服务的架构设计、编码实现与持续迭代，保障系统稳定与可扩展', '参与需求分析与技术方案评审，拆解任务并推动高质量交付', '设计合理的数据库模型与接口，持续优化接口性能、并发能力与资源成本', '建设监控告警、自动化测试与工程规范，提升团队交付效率'], requirements: ['本科及以上学历，3 年以上后端开发经验，扎实的计算机基础', '熟练掌握 Java / Go / Node.js 中至少一门语言，熟悉常用框架与设计模式', '熟悉 PostgreSQL / MySQL、Redis、消息队列等常用中间件，具备高并发或分布式系统实践经验', '具备良好的问题定位能力、工程素养与跨团队协作能力'], bonus: ['有微服务拆分、云原生部署（Kubernetes）经验', '有 HR SaaS、企业服务或 AI 应用相关经验'] },
  { match: /产品经理|产品专家|产品负责人|产品规划/i, responsibilities: ['负责所辖业务线的需求调研、产品规划与路线图制定，明确阶段目标与优先级', '深入理解用户与业务场景，输出清晰的需求文档、原型与验收标准', '协同设计、研发、测试与运营推动产品高质量上线，并对上线效果进行复盘', '建立核心指标体系，基于数据持续迭代产品体验与业务价值'], requirements: ['本科及以上学历，3 年以上互联网或企业服务产品经验', '具备完整的产品从 0 到 1 或规模化迭代经验，逻辑清晰、文档能力强', '熟悉需求分析、用户研究、数据分析等方法，能独立推动跨部门项目', '优秀的沟通表达与推动能力，结果导向'], bonus: ['有 HR SaaS、招聘、人事或 AI 产品经验', '具备 SQL / 数据分析能力，能独立完成数据验证'] },
  { match: /设计|ui|ux|视觉|交互/i, responsibilities: ['负责产品界面的交互与视觉设计，输出高质量的设计稿与设计规范', '参与用户研究、可用性测试与竞品分析，将洞察转化为设计策略', '与产品、前端紧密协作，跟进还原度与上线体验，持续优化设计系统', '沉淀组件规范与设计资产，提升团队设计效率与一致性'], requirements: ['本科及以上学历，设计相关专业，3 年以上 UI / UX 设计经验', '熟练使用 Figma 等设计工具，具备扎实的交互与视觉功底', '有完整的 B 端或复杂业务系统设计经验，作品集能体现思考过程', '良好的沟通能力与用户同理心'], bonus: ['有设计系统、数据可视化或 AI 产品设计经验', '具备基础的 HTML / CSS 理解或前端协作经验'] },
  { match: /招聘|hr|人事|人力|hrbp|人才/i, responsibilities: ['负责所辖业务线的招聘需求澄清、人才寻访、面试安排与 Offer 跟进，保障编制按时到位', '拓展并维护招聘渠道（官网、招聘平台、内推、猎头等），持续优化候选人体验', '与用人部门负责人共同明确人才画像，参与面试评估与录用决策', '沉淀招聘数据与人才库，定期复盘渠道效果与招聘周期，提出改进方案'], requirements: ['本科及以上学历，3 年以上招聘或人力资源相关经验，有技术 / 产品岗位招聘经验优先', '熟悉招聘全流程与常用渠道，具备较强的主动寻访与面试甄别能力', '良好的沟通协调与推动能力，能在多任务并行下保持交付质量', '结果导向，具备数据意识与持续改进意识'], bonus: ['有 HR SaaS、互联网或 AI 团队招聘经验', '有校园招聘、雇主品牌或招聘运营项目经验'] },
  { match: /测试|qa|质量/i, responsibilities: ['负责所辖产品的测试方案设计、用例编写与执行，保障交付质量', '建设并维护接口 / UI 自动化测试与回归体系，提升测试效率与覆盖率', '参与需求评审与技术方案评审，提前识别质量风险并推动解决', '跟踪线上问题与缺陷数据，推动研发持续改进质量'], requirements: ['本科及以上学历，3 年以上软件测试经验', '熟悉功能测试、接口测试与常见自动化测试框架（如 Pytest / Playwright）', '具备基础的 SQL 与问题定位能力，了解持续集成流程', '细致严谨，沟通顺畅，具备较强的责任心'], bonus: ['有性能测试或安全测试经验', '有测试平台建设或 AI 辅助测试实践'] },
  { match: /数据|分析师|bi|增长/i, responsibilities: ['负责业务数据体系建设，搭建核心指标看板与日常经营分析报告', '围绕用户增长、转化、留存等关键环节开展专题分析，输出可落地的策略建议', '与产品、运营、业务团队协作，推动数据驱动的决策与实验验证', '维护数据口径与数据质量，提升团队数据使用效率'], requirements: ['本科及以上学历，3 年以上数据分析经验', '精通 SQL，熟练使用 Excel / Power BI / Tableau 等工具，具备扎实的统计与逻辑能力', '有较强的业务理解与问题拆解能力，能独立完成从取数到结论的闭环', '良好的表达与推动能力'], bonus: ['有 HR SaaS 或 B 端业务分析经验', '具备 Python 数据处理或 A/B 实验设计能力'] },
  { match: /销售|商务|bd|客户经理|渠道/i, responsibilities: ['负责目标行业客户的开拓与关系维护，完成个人及团队销售目标', '深入挖掘客户需求，协调售前与产品团队输出解决方案并推动签约', '管理销售漏斗与商机跟进，准确预测业绩并持续优化转化', '维护长期客户关系，推动续约与增购'], requirements: ['本科及以上学历，3 年以上企业服务或 SaaS 销售经验', '具备较强的客户开拓、商务谈判与方案呈现能力', '结果导向，抗压能力强，有良好的团队协作意识', '熟悉目标行业客户资源与决策链'], bonus: ['有 HR SaaS、人力资源服务或 AI 产品销售经验', '有中大型企业客户成功签约案例'] },
  { match: /财务|会计|税务|审计/i, responsibilities: ['负责公司日常财务核算、凭证审核与月度结账，确保账务真实准确', '编制财务报表与管理报表，开展费用、成本与经营分析', '负责税务申报、税务筹划与外部审计对接，控制财税合规风险', '优化财务流程与内控制度，提升财务运营效率'], requirements: ['本科及以上学历，财务、会计相关专业，3 年以上财务相关经验', '熟悉企业会计准则、税法与常见财务系统，具备扎实的核算与分析能力', '工作严谨细致，具备良好的沟通与跨部门协作能力', '持有初级会计职称及以上资格'], bonus: ['有中级会计师、CPA 或税务师资格', '有 SaaS / 互联网企业财务经验'] },
  { match: /运营|内容|用户增长|社区|市场/i, responsibilities: ['负责所辖产品 / 业务的用户运营、内容运营或活动运营，达成阶段性增长目标', '洞察用户需求与行为数据，策划并落地运营活动，持续提升活跃、留存与转化', '与产品、市场、销售等团队协作，推动运营策略与产品功能联动', '定期复盘运营数据与投入产出，沉淀可复制的方法论'], requirements: ['本科及以上学历，3 年以上相关运营经验', '具备较强的数据分析与复盘能力，能基于数据优化运营动作', '优秀的文案表达、活动策划与项目推进能力', '对用户有同理心，执行力强'], bonus: ['有 B 端 / SaaS 用户运营或增长经验', '有 AI 产品运营或内容社区运营经验'] },
];
const DEFAULT_JD: JdTemplate = { match: /.*/, responsibilities: ['负责所辖岗位核心业务工作的规划、执行与持续优化，达成既定目标', '与上下游团队紧密协作，推动项目按计划高质量交付', '沉淀工作方法与最佳实践，持续提升个人与团队产出效率', '关注行业趋势与业务变化，主动提出改进建议'], requirements: ['本科及以上学历，相关专业，3 年以上相关岗位工作经验', '具备扎实的专业能力与独立负责完整工作的经验', '良好的沟通协作与问题解决能力，结果导向', '积极主动，具备较强的学习能力与责任心'], bonus: ['有同行业头部企业或高速成长团队经验', '有跨团队项目或从 0 到 1 经验'] };

export async function aiRoutes(app: FastifyInstance, db: Db): Promise<void> {
  app.post('/api/ai/job-description', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'ai:use');
    const body = parse(z.object({ title: z.string().min(1, '请先填写职位名称').max(80), org_name: z.string().max(80).optional().nullable(), responsibilities: z.string().max(4000).optional().nullable(), requirements: z.string().max(4000).optional().nullable(), tone: z.enum(['professional', 'friendly', 'concise']).default('professional') }), req.body);
    const tpl = JD_TEMPLATES.find((t) => t.match.test(body.title)) ?? DEFAULT_JD;
    const userResp = splitHints(body.responsibilities); const userReq = splitHints(body.requirements);
    const resp = userResp.length ? userResp : tpl.responsibilities;
    const reqs = userReq.length ? userReq : tpl.requirements;
    const tonePrefix = body.tone === 'friendly' ? '在这里，我们相信好的团队能让每个人走得更远。' : body.tone === 'concise' ? '' : `${body.org_name ? body.org_name + ' · ' : ''}我们正在寻找一位优秀的「${body.title}」，与我们一起把业务做得更好。`;
    const lines: string[] = [];
    lines.push(`# ${body.title}${body.org_name ? ' · ' + body.org_name : ''}`);
    if (tonePrefix) lines.push('', tonePrefix);
    lines.push('', '【岗位职责】', ...resp.map((r, i) => `${i + 1}. ${r}`));
    lines.push('', '【任职要求】', ...reqs.map((r, i) => `${i + 1}. ${r}`));
    lines.push('', '【加分项】', ...tpl.bonus.map((b) => `· ${b}`));
    lines.push('', '【我们提供】', '· 有竞争力的薪酬与年度调薪机会', '· 五险一金、带薪年假、年度体检与节日福利', '· 扁平务实的团队氛围与清晰的职业发展通道');
    const jd = lines.join('\n');
    const requirementsText = reqs.join('\n');
    return { job_description: jd, requirements: requirementsText, note: '由本地规则引擎根据职位类别生成，可直接编辑后保存；接入大模型后可替换为模型生成。', engine: 'local-rules-v1' };
  });

  app.post('/api/ai/resume-screen', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'ai:use');
    const body = parse(z.object({ application_id: z.string().uuid() }), req.body);
    const row = await db.one(
      `SELECT a.id, a.stage, a.status, c.name AS candidate_name, c.current_title, c.current_company, c.years_experience, c.education, c.skills, c.resume_summary, c.major, r.title AS requisition_title, r.requirements, r.job_description, r.salary_min, r.salary_max
       FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN job_requisitions r ON r.id=a.requisition_id WHERE a.id=$1 AND a.tenant_id=$2`, [body.application_id, ctx.tenantId]);
    if (!row) throw notFound('应聘申请');
    const jdText = [row.requisition_title, row.requirements, row.job_description].filter(Boolean).join('\n');
    const reqSkills = extractSkills(jdText);
    const candSkills = Array.from(new Set([...extractSkills(row.resume_summary || ''), ...extractSkills((Array.isArray(row.skills) ? row.skills : []).join(' '))]));
    const matched = reqSkills.filter((s) => candSkills.includes(s));
    const gaps = reqSkills.filter((s) => !candSkills.includes(s));
    const extra = candSkills.filter((s) => !reqSkills.includes(s));
    const requiredYears = extractYearsRequired(jdText);
    const candYears = Number(row.years_experience ?? 0);
    const skillScore = reqSkills.length ? matched.length / reqSkills.length : 0.5;
    let expScore = 0.7;
    if (requiredYears) expScore = candYears >= requiredYears ? 1 : Math.max(0, candYears / requiredYears);
    else expScore = Math.min(1, 0.5 + candYears / 20);
    const eduText = String(row.education ?? '');
    const eduScore = /博士|硕士|研究生|本科|bachelor|master|phd/i.test(eduText) ? 1 : eduText ? 0.7 : 0.5;
    const score = Math.max(0, Math.min(100, Math.round((skillScore * 0.6 + expScore * 0.28 + eduScore * 0.12) * 100)));
    const recommendation = score >= 80 ? 'strong' : score >= 65 ? 'yes' : score >= 50 ? 'maybe' : 'no';
    const recommendationLabel = recommendation === 'strong' ? '强匹配' : recommendation === 'yes' ? '匹配' : recommendation === 'maybe' ? '待定' : '不匹配';
    const parts: string[] = [];
    if (reqSkills.length) parts.push(`岗位关键技能 ${reqSkills.length} 项，候选人命中 ${matched.length} 项${matched.length ? '（' + matched.join('、') + '）' : ''}`);
    else parts.push('岗位描述中未提取到明确技能关键词，主要依据经验与教育背景评估');
    if (gaps.length) parts.push(`未体现：${gaps.join('、')}`);
    if (requiredYears) parts.push(`要求 ${requiredYears} 年以上经验，候选人 ${candYears} 年${candYears >= requiredYears ? '，符合要求' : '，存在差距'}`);
    else parts.push(`候选人相关经验约 ${candYears} 年`);
    if (extra.length) parts.push(`额外亮点：${extra.slice(0, 5).join('、')}`);
    const suggestion = recommendation === 'strong' ? '建议优先安排面试，重点验证项目深度与稳定性。' : recommendation === 'yes' ? '建议进入面试环节，围绕未体现的技能点做针对性提问。' : recommendation === 'maybe' ? '建议电话初筛后再决定是否安排面试。' : '与当前岗位画像差距较大，建议谨慎推进或考虑其他岗位。';
    return { score, recommendation, recommendation_label: recommendationLabel, matched, gaps, extra, required_years: requiredYears, candidate_years: candYears, summary: parts.join('；') + '。' + suggestion, engine: 'local-rules-v1', note: '本地规则引擎评估结果，仅供招聘决策参考。' };
  });

  app.post('/api/ai/interview-questions', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'ai:use');
    const body = parse(z.object({ application_id: z.string().uuid(), focus: z.string().max(200).optional().nullable() }), req.body);
    const row = await db.one(
      `SELECT a.id, c.name AS candidate_name, c.current_title, c.skills, c.resume_summary, r.title AS requisition_title, r.requirements, r.job_description
       FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN job_requisitions r ON r.id=a.requisition_id WHERE a.id=$1 AND a.tenant_id=$2`, [body.application_id, ctx.tenantId]);
    if (!row) throw notFound('应聘申请');
    const jdSkills = extractSkills([row.requirements, row.job_description].filter(Boolean).join('\n'));
    const candSkills = extractSkills((Array.isArray(row.skills) ? row.skills : []).join(' '));
    const skills = Array.from(new Set([...jdSkills.filter((s) => candSkills.includes(s)), ...jdSkills, ...candSkills])).slice(0, 4);
    const questions: Array<{ category: string; question: string; intent: string }> = [];
    questions.push({ category: '开场与经历', question: `请用 2-3 分钟介绍你最近一段工作经历，以及你在「${row.requisition_title}」方向上最擅长、最有代表性的成果。`, intent: '考察表达条理性、经验相关性与自我认知' });
    const special: Record<string, string> = {
      'AI': '你如何评估一个大模型应用的效果与可靠性？请举例说明你如何处理幻觉、提示词稳定性或效果回归问题。',
      'RAG': '请介绍一次你设计或优化 RAG 检索链路的经历：切分、召回、重排与评估分别怎么做的，效果提升了多少？',
      'Agent': '请描述一个你参与的 Agent / 工作流自动化项目：如何拆解任务、处理工具调用失败与兜底？',
      '招聘': '请复盘一次你从需求澄清到候选人入职的完整招聘项目：渠道如何组合、最难招的岗位是什么、你如何判断候选人的适配度？',
      '面试评估': '请分享一次你否决用人部门录用意见的经历：你的依据是什么，如何沟通并最终达成一致？',
      '团队管理': '请分享一次你帮助团队成员提升绩效或解决冲突的经历，你具体做了什么，结果如何？',
      '产品规划': '请选一个你主导的产品功能，说明你如何从用户问题出发定义需求、排优先级并验证效果。',
      '用户研究': '请举例说明一次用户研究结论改变了产品决策的经历：你如何设计方案、避免引导性提问并推动落地？',
      '需求分析': '当业务方提出的需求目标不清晰或相互冲突时，你通常如何澄清和拆解？请举一个真实例子。',
      '高并发': '请结合具体场景说明你如何定位并优化一个高并发接口的性能瓶颈，优化前后的关键指标是多少？',
      '微服务': '请描述一次服务拆分或跨服务一致性问题的处理经历，你如何权衡边界、事务与可观测性？',
      '性能优化': '请分享一个你主导的前端性能优化案例：如何度量、定位瓶颈、采取了哪些手段、最终提升了多少？',
      '数据分析': '请举一个你通过数据分析发现业务问题并推动改进的例子：口径如何定义，结论如何验证？',
      '商务谈判': '请分享一次你推动关键客户签约的谈判经历：对方的核心顾虑是什么，你如何设计让步与交换？',
    };
    for (const s of skills) {
      const q = special[s] || `请结合一个具体项目，说明你在「${s}」上的实践：当时的目标、你负责的部分、遇到的最大挑战和最终结果。`;
      questions.push({ category: `专业能力 · ${s}`, question: q, intent: `验证「${s}」的真实项目经验与深度，区分“了解”与“做过”` });
    }
    if (body.focus) questions.push({ category: '重点追问', question: `关于「${body.focus}」，请结合过往经历谈谈你的做法与思考，并给出一个可量化的结果。`, intent: '针对本次面试关注点做深入验证' });
    questions.push({ category: '协作与影响力', question: '请讲一次你与业务方或协作方意见不一致的经历：分歧在哪里，你如何推动达成一致？结果如何？', intent: '考察沟通协作、冲突处理与推动力' });
    questions.push({ category: '规划与动机', question: `如果入职后前 90 天只能完成三件事，你会优先做什么？为什么？`, intent: '考察目标感、业务理解与岗位动机' });
    return { questions, engine: 'local-rules-v1', note: '由本地规则引擎结合岗位要求与候选人技能生成，可按需删改。' };
  });
}
