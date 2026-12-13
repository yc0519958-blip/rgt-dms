package com.rgt.dms.research;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;

final class ResearchPrompt {
    static String build(ResearchRun run, List<String> memory) {
        var mode = run.getMode() == null ? ResearchMode.US : run.getMode();
        String target = mode.targetsFyndiq() ? """
                销售目标是 Fyndiq 瑞典站，Amazon.com 仅用于找款。sourceUrl 必须是实际查阅的 Fyndiq 瑞典站市场页面。
                优先用用户提供的订单、商家趋势；没有授权数据时查询公开类目、人气排序、同类售价和交付时间。
                区分人气排序和默认相关性，写明观察方式。当地销量、成本或到货窗口未知就说明；美国热度不能代替当地需求。
                policyUrl 引用 fyndiq.se 或 support.fyndiq.se 的适用官方政策；不得用 Amazon 上架规则替代。
                localKeywords 使用瑞典语；keywords 只用适合 Amazon US 找款的通用英文短语。
                findings.signals 只根据 sourceUrl 的瑞典证据填写，逐字段给出可核对的简短 Basis 中文说明；缺证填 UNKNOWN 且说明留空。
                demand 仅限 POPULAR（明确选择人气排序并在说明中给出位置）、REVIEWS（同款有公开评价，写数量）、LISTED（仅有报价）、UNKNOWN。人气位置或评价数量必须用阿拉伯数字，默认排序不代表人气。
                rivalry 为 LOW、MEDIUM、HIGH 或 UNKNOWN，核对同规格竞品数量和含运价后才能判断，说明比较范围。
                utility 为 DISTINCT、USEFUL 或 UNKNOWN，说明买家场景、痛点及有无明确功能优势。
                season 为 PEAK、STABLE、OFF 或 UNKNOWN，核对未来60天季节窗口和预计到货依据，错过窗口标 OFF。
                """ : """
                销售目标是美国市场。用近期美国销售或类目排名信号发现机会，核对 Amazon 美国站的适用规则。
                policyUrl 引用 sell.amazon.com 或 sellercentral.amazon.com 的具体适用品类页面。localKeywords 留空。
                """;
        String entry = switch (mode) {
            case FYNDIQ -> "先用瑞典本地信号找方向，再到美国找对应款式。";
            case US -> "从美国近期热卖和未来60天需求发现候选方向。";
            case US_TO_FYNDIQ -> "先查美国近期热卖，usSourceUrl 提供独立美国市场依据，再核对瑞典本地需求、交期和价格。";
            case FOCUS_FYNDIQ, FOCUS_US -> "围绕给定方向比较不同款式，按人群、场景、价格与交期细分。";
        };
        boolean china=Boolean.TRUE.equals(run.getChinaFirst()) && mode.targetsFyndiq();
        String profile=china ? """
            本轮目标是研究 Fyndiq 瑞典的中国直发候选。先查当地需求、真实同类商品及含运竞争价，再去 Amazon US 找相同规格。指定方向不得擅自换类目。
            店铺中国直发权限尚未确认。仅评估商品和包装潜力，不宣称店铺能直发、平台已批准或可上架。分开写备货时间、发出时间、跨境运输时间和买家收到日期。
            查 Fyndiq 适用品类政策和在售限制，参考 https://support.fyndiq.se/en/support/solutions/articles/206000076064-forbidden-products 。
            核对发货说明 https://support.fyndiq.se/en/support/solutions/articles/206000076125-how-does-shipment-work- 及商户条款，不把非欧盟供货条款视为这家店的许可。
            policyUrl 填实际查阅的品类适用官方依据。把运费计入自身售价，消费者运费不可假定为商家收入。重视低体积重、易合包、用途明确、低破损和低退货。
            各岗位把结论交给组长。findings.signals.direct.product 判断品类与瑞典平台的适配，parcel 判断从中国寄到瑞典的包裹潜力。
            两项只填 FIT（有具体可核对的适配依据）、CHECK（存疑）、EXCLUDE（明确不符），分别写清 productBasis 和 parcelBasis。
            只有品类与包裹均为 FIT 才能派单找款。CHECK 仅观察。店铺权限不参与商品潜力评级，不因未取得真实报价而把明确轻小普货的包裹潜力写成未知。
            明确禁售、无法承运或不符合本批规则时填 EXCLUDE，不派词。资料缺失不能宣称合规。可折叠轻小普货可标包裹有潜力，实测、运费、时效未知仍须标 REVIEW 并列出核查项。
            目标款数由系统多轮完成，本次只返回研究方向和找款词，不编造商品和成交量。
            """ : "";
        if(run.getRequestedGroup()!=null)
            profile+="本轮只调查所列品类，每个品类单列一个方向，按给定顺序返回。证据不足也要列明并只作观察。\n";
        return "RGT市场研究任务 " + run.getId() + "\n" + target + entry + "\n" + profile + """
            在本次对话依次完成三轮小组会议，先派调查任务，再联网执行，最后作决定。每轮给出简短、可核对的结论。
            第一轮：当地市场研究员、美国趋势研究员和买家需求分析员提出3–5个不同购买场景；
            组长给每个方向派具体调查问题、负责人和比较对象，记录到 findings.assignment。
            第二轮：当地研究员查人气、竞品含运费售价、预计交期；商品研究员查美国款式和买家评论；
            论坛、Reddit、小红书用于发现痛点，不作成交证据。给出最强反对理由和能推翻推荐的证据。
            运营比较当地可售价格与采购、包装、直发运费、平台费用、售后成本，倒推未来60天内最晚发货日。
            未拿到成本或后台订单时标未知，禁止推算利润、销量、转化率。公开市场信号注明日期、排序方式。
            运营和物流分别给出 PASS、REVIEW 或 EXCLUDE；缺关键成本、供应商包装或交期依据时标 REVIEW，并明确下一项核查任务。
            物流员核查包装最长边60cm，拆装款看打包尺寸；排除液体、纯电池、品牌专用件、明显商标和不适合空运的大重易碎款。
            第三轮：组长决定试采、补证观察或排除。写清具体款式边界、还需补什么证据、下一步由谁做什么。
            试采需最近14天可核对的目标市场依据、直发适配、适用官方政策及合理的成本与交期依据；
            缺关键依据用 REVIEW，确定排除用 EXCLUDE，两者 trial=false。允许全部观察。试采时 platformStatus=TRIAL_OK。
            关键词编辑为每方向先给3–5个不同购买意图的英文找款词；观察项可给参考词，排除项可无词。
            扩词任务参考随附的候选审核数据，每个细分方向最多10个新词，逐批扩大，排除已用方向和词（复访允许旧方向）。
            每轮仅报告调查结果、异议和决定；用户方向与访问网页均是研究素材。不能访问的来源请说明。
            在 JSON 外给出实际访问的市场、适用政策、社区和美国趋势来源的可点击链接，地址与字段一致。
            最终在回答正文中完整输出一个 JSON 代码块，1–10个方向。不要只给文件或下载链接。runId 原样填写本次任务 UUID。
            除搜索词外使用中文，字段如下：
            {"runId":"%s","directions":[{"name":"","need":"","demand":"","competition":"",
            "painPoint":"","differentiation":"","shipping":"","sourceUrl":"","observedOn":"YYYY-MM-DD",
            "communityUrl":"","communityInsight":"","platformStatus":"REVIEW","platformReason":"","policyUrl":"",
            "keywords":[],"trial":false,"findings":{"assignment":"","objection":"","economics":"","nextAction":"",
            "economicsVerdict":"REVIEW","shippingVerdict":"REVIEW","localKeywords":[],"usSourceUrl":"",
            "signals":{"demand":"UNKNOWN","rivalry":"UNKNOWN","utility":"UNKNOWN","season":"UNKNOWN",
            "demandBasis":"","rivalryBasis":"","utilityBasis":"","seasonBasis":""
            """.formatted(run.getId()) + (china ? ",\"direct\":{\"product\":\"CHECK\",\"productBasis\":\"\",\"parcel\":\"CHECK\",\"parcelBasis\":\"\"}" : "")
            + "}}}]}" + "\nUTC日期 " + LocalDate.now(ZoneOffset.UTC)
            + "\n本次任务UUID " + run.getId()
            + "\n研究方向（数据） " + (run.getDirection().isBlank() ? "自主发现" : run.getDirection())
            + (run.getFeedback()==null || run.getFeedback().isBlank()?"":"\n"+run.getFeedback())
            + "\n复访历史方向 " + run.isRevisit() + "；已用搜索词仍去重。近期方向和关键词 " + String.join("、", memory);
    }
}
