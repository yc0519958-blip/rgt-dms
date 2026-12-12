package com.rgt.dms.service;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Home-direction keep vs hard-ban / off-niche reject rules for Amazon candidate bulk grading.
 */
final class CandidateHomeSelectionRules {

    private CandidateHomeSelectionRules() {
    }

    /** Five home niches: storage, bathroom, furniture protect, cleaning, curtain. */
    static final Pattern HOME_NICHE = Pattern.compile(
            "\\b(drawer|divid(er|ers)|organiz(er|ers|ing)|closet|wardrobe|shelf|hanging\\s+organiz|"
                    + "shoe\\s+organiz|under\\s*shelf|basket|bin|storage|"
                    + "shower\\s+caddy|bathroom|tooth\\s*brush|soap\\s*dish|toilet\\s*paper|"
                    + "felt\\s+(pad|pads)|furniture\\s*(pad|pads|corner|guard|guards)|"
                    + "chair\\s*leg|door\\s*stop(per)?|corner\\s*guard|"
                    + "microfiber|lint\\s*roller|dustpan|scrub\\s*brush|squeegee|cleaning\\s*(cloth|brush|tool)|"
                    + "curtain|tieback|tension\\s*rod|rod\\s*bracket|clip\\s*ring)\\b"
                    + "|收纳|抽屉|衣柜|置物|浴室|牙刷|肥皂|卷纸|毛毡|防撞|椅脚|门挡|清洁|除尘|窗帘|绑带|伸缩杆",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    static final Pattern COSMETIC_WORD = Pattern.compile(
            "\\b(cosmetic|makeup|serum|lotion|perfume|skincare)\\b",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    static final Pattern STORAGE_WORD = Pattern.compile(
            "\\b(organiz|storage|drawer|tray|bin|caddy|divider)\\b",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    static final Pattern HARD_BAN = Pattern.compile(
            "\\b(gift\\s*cards?|kindle|e-?book|subscription|fire\\s*tv|echo\\s*dot|\\balexa\\b|"
                    + "vape|tobacco|wine|beer|alcohol|edible|snack|vitamin|supplement|"
                    + "medical|pharma|\\bdrug\\b|"
                    + "adult|sex\\s*toy|lithium|batter(y|ies)|rechargeable\\s*battery|"
                    + "iphone|ipad|macbook|laptop|washing\\s*machine|"
                    + "weapon|\\bgun\\b|ammunition|pesticide|herbicide|laser\\s*pointer|"
                    + "magnetic\\s*(cube|block|balls?)|teether|teething|bite\\s*toy|"
                    + "tattoo|piercing|counterfeit|replica|"
                    + "disposable\\s*(straw|plate|cup|cutlery|fork|spoon)|"
                    + "pet\\s*food|dog\\s*food|cat\\s*food|food\\s*for\\s*(dog|cat|pet))\\b"
                    + "|食品|药品|医疗|烟草|毒品|仿牌|激光笔|农药|磁力方块|牙胶|纹身|穿刺|"
                    + "一次性(吸管|餐盘|杯子|餐具)|宠物粮|武器",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    /** Weapon knives only — kitchen knife docks / silverware trays are home storage. */
    static final Pattern WEAPON_KNIFE = Pattern.compile(
            "\\b(tactical|hunting|pocket|combat|switchblade)\\s*knives?\\b|\\bswitchblade\\b",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    static final Pattern MEDICINE_PRODUCT = Pattern.compile(
            "\\bmedicine\\b(?!\\s*cabinet)",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    static final Pattern LIQUID = Pattern.compile(
            "\\b(liquid|oil|juice|syrup|sauce|cream|gel|spray|refill|essential\\s*oil)\\b"
                    + "|液体|精油|喷雾|胶水",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    static final Pattern IP_BAN = Pattern.compile(
            "\\b(disney|nike|adidas|gucci|louis\\s*vuitton|\\blv\\b|supreme|pokemon|marvel|"
                    + "hello\\s*kitty|sanrio|\\blego\\b|star\\s*wars|harry\\s*potter|"
                    + "amazon\\s*basics|amazon\\s*essentials|amazon\\s*brand)\\b",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    /** Clear off-niche signals when home niche keywords are absent. */
    static final Pattern OFF_NICHE = Pattern.compile(
            "\\b(toy|toys|lego|puzzle|plush|doll|"
                    + "dress|shirt|pants|shoes|sneaker|apparel|clothing|jewelry|necklace|earring|"
                    + "phone\\s*case|tablet|camera|headphone|earbud|speaker|charger|cable|"
                    + "sofa|mattress|desk\\s*chair|bookshelf\\s*unit|dining\\s*table|"
                    + "garden\\s*tool|power\\s*tool|drill|"
                    + "makeup|skincare|candle|incense|"
                    + "car\\s*seat|stroller|baby\\s*bottle)\\b"
                    + "|玩具|服饰|鞋|珠宝|手机|耳机|沙发|床垫|电钻|美妆|婴儿车",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    static String blob(String title, String category, String productDirection, String imageNote) {
        StringBuilder sb = new StringBuilder();
        append(sb, title);
        append(sb, category);
        append(sb, productDirection);
        append(sb, imageNote);
        return sb.toString().toLowerCase(Locale.ROOT);
    }

    private static void append(StringBuilder sb, String part) {
        if (part == null || part.isBlank()) return;
        if (!sb.isEmpty()) sb.append(' ');
        sb.append(part.trim());
    }

    /**
     * @return Chinese note ≤40 chars if should disqualify; null to keep PENDING.
     */
    static String disqualifyReason(String text) {
        if (text == null || text.isBlank()) return null;
        boolean home = HOME_NICHE.matcher(text).find();
        boolean storage = STORAGE_WORD.matcher(text).find();
        String checked = text.matches("(?is).*(laundry bags?|wash bags?|washing bags?|洗衣袋).*")
                ? text.replaceAll("(?i)washing\\s*machine", "") : text;
        if (HARD_BAN.matcher(checked).find()) return "命中禁售/危险品类关键词";
        if (MEDICINE_PRODUCT.matcher(text).find() && !storage) return "命中药品相关禁售";
        if (WEAPON_KNIFE.matcher(text).find()) return "命中刀具/武器相关";
        if (COSMETIC_WORD.matcher(text).find() && !home && !storage) {
            return "命中化妆品本体禁售";
        }
        if (IP_BAN.matcher(text).find()) return "命中品牌或IP仿牌风险";
        if (LIQUID.matcher(text).find() && !home && !storage) {
            return "疑似液体/喷雾，不适合空运直发";
        }
        if (!home && !storage && OFF_NICHE.matcher(text).find()) {
            return "偏离家居收纳/浴室/防护/清洁/窗帘方向";
        }
        return null;
    }
}
