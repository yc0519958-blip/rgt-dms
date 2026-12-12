package com.rgt.dms.research;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.*;
interface PickCampaigns extends JpaRepository<PickCampaign,String> {
    Optional<PickCampaign> findFirstByOrderByStartedDesc();
    List<PickCampaign> findTop12ByOrderByStartedDesc();
}
