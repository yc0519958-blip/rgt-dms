package com.rgt.dms.research;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface ResearchMemories extends JpaRepository<ResearchMemory,String> {
    List<ResearchMemory> findTop60ByOrderByLastUsedDesc();
}
