package com.rgt.dms.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.domain.entity.CandidateItem;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ChinaSelectionPromptTest {
    @Test void candidateMustBeCheckedAgainstItsAssignedDirection() {
        var service=new CandidateSelectionService(null,null,null,new ObjectMapper());
        var item=new CandidateItem();
        item.setId(16L);
        item.setTitle("Fine mesh laundry bag");
        assertEquals("",service.directInstructions(List.of(item)));
        item.setCampaignId("task");
        item.setMarketEvidence("{\"direction\":\"洗衣袋\"}");
        var prompt=service.directInstructions(List.of(item));
        assertTrue(prompt.contains("中国直发"));
        assertTrue(prompt.contains("洗衣袋"));
        assertTrue(prompt.contains("Fine mesh laundry bag"));
        assertTrue(prompt.contains(CandidateSelectionService.formatCandidateId(16L)));
        assertTrue(prompt.contains("不能承诺可上架"));
    }
}
