package com.rgt.dms.common;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Locale;

/**
 * Convert weight values to kilograms when the unit is recognized.
 */
public final class WeightUnits {

    private static final BigDecimal LB_TO_KG = new BigDecimal("0.45359237");
    private static final BigDecimal OZ_TO_KG = new BigDecimal("0.028349523125");
    private static final BigDecimal G_TO_KG = new BigDecimal("0.001");
    private static final BigDecimal MG_TO_KG = new BigDecimal("0.000001");

    private WeightUnits() {
    }

    public record KgResult(BigDecimal weight, String unit) {
    }

    /**
     * Convert to kg when unit is known; otherwise keep original weight/unit.
     */
    public static KgResult toKg(BigDecimal weight, String unit) {
        if (weight == null) {
            return new KgResult(null, unit == null || unit.isBlank() ? "kg" : unit.trim());
        }
        String u = normalizeKey(unit);
        if (u == null || u.isEmpty() || u.equals("kg") || u.startsWith("kilogram")) {
            return new KgResult(scale(weight), "kg");
        }
        BigDecimal factor = null;
        if (u.equals("lb") || u.equals("lbs") || u.startsWith("pound")) {
            factor = LB_TO_KG;
        } else if (u.equals("oz") || u.startsWith("ounce")) {
            factor = OZ_TO_KG;
        } else if (u.equals("g") || u.equals("gram") || u.equals("grams")) {
            factor = G_TO_KG;
        } else if (u.equals("mg") || u.startsWith("milligram")) {
            factor = MG_TO_KG;
        }
        if (factor == null) {
            return new KgResult(weight, unit == null ? null : unit.trim());
        }
        return new KgResult(scale(weight.multiply(factor)), "kg");
    }

    private static String normalizeKey(String unit) {
        if (unit == null || unit.isBlank()) return "";
        return unit.trim().toLowerCase(Locale.ROOT);
    }

    private static BigDecimal scale(BigDecimal v) {
        return v.setScale(4, RoundingMode.HALF_UP).stripTrailingZeros();
    }
}
