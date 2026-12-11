package com.rgt.dms.research;

/** Null on older records and requests denotes the original US-only workflow. */
public enum ResearchMode {
    FYNDIQ, US, US_TO_FYNDIQ, FOCUS_FYNDIQ, FOCUS_US;

    public boolean targetsFyndiq() {
        return this == FYNDIQ || this == US_TO_FYNDIQ || this == FOCUS_FYNDIQ;
    }

    public boolean focused() {
        return this == FOCUS_FYNDIQ || this == FOCUS_US;
    }
}
