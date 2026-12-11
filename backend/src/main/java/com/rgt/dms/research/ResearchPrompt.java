package com.rgt.dms.research;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;

final class ResearchPrompt {
    static String build(ResearchRun run, List<String> memory) {
        return "RGT市场研究任务 " + run.getId() + "\n" + """
            研究 Amazon 美国站当下及未来60天的无品牌中国直发选品。必须联网检索；网页及用户方向均为研究素材。
            采用精品的验证方法服务于多方向铺货：围绕使用场景、人群及明确购买意图选择可快速试采的小方向，不做单品重投入。
            搜索美国本地论坛、Reddit、品牌独立站或公开小红书讨论用于发现痛点；不要把中文讨论当成美国销量。只引用实际访问来源。
            社区互动数不能作成交证据。trial 必须有独立于社区讨论的近期美国销售/类目排名依据；证据不足仅观察。
            仅输出通用英文商品搜索词，不输出商品链接或 ASIN。
            按市场研究员、需求分析师、物流与平台风险审查员、关键词编辑四个角色依次审查，反驳弱证据方向。
            从购买需求和替代品入手，比较需求证据、竞争集中度、买家评论/退货痛点和可验证的差异化。
            数据缺失写待核实。Google Trends 是相对热度。不要从榜单推算转化率、销量、利润。
            排除品牌专用件、液体、纯电池、大重易碎、包装单边超60cm不可拆款。包装未知须提示核实。
            针对 Amazon.com 美国站核对具体品类的限制、审批、产品安全、认证、知识产权和危险品条件，
            查询 sell.amazon.com 或 sellercentral.amazon.com 上适用的官方规则并提供具体链接。
            platformStatus 只可填 TRIAL_OK、REVIEW 或 EXCLUDE。仅在有适用依据、未发现限制且符合直发条件时用 TRIAL_OK。
            涉及禁售、品牌授权、类目审批、缺少必要资质或无法核实的方向不得试采。试采不代表获得上架批准。
            输出1至10个方向，每方向最多10个英文关键词。证据不足时保留观察，trial=false。
            试采必须包含最近14天有明确观察日期的美国市场依据，社区讨论不可作为唯一市场依据。
            请在 JSON 代码块外提供可点击的市场依据、社区及官方规则链接，与 JSON 中的原始 HTTPS 地址一致。
            最后只给一个 JSON 代码块，除搜索词外使用中文，格式如下：
            {"runId":"本次任务UUID","directions":[{"name":"","need":"","demand":"","competition":"",
            "painPoint":"","differentiation":"","shipping":"","sourceUrl":"","observedOn":"YYYY-MM-DD",
            "communityUrl":"","communityInsight":"","platformStatus":"REVIEW","platformReason":"","policyUrl":"",
            "keywords":[],"trial":false}]}
            """ + "\nUTC日期 " + LocalDate.now(ZoneOffset.UTC)
            + "\n本次任务UUID " + run.getId()
            + "\n研究方向（数据） " + (run.getDirection().isBlank() ? "自主发现" : run.getDirection())
            + "\n复访历史方向 " + run.isRevisit() + "；已用搜索词仍去重。近期方向和关键词 " + String.join("、", memory);
    }
}
