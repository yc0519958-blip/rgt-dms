package com.rgt.dms.research;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.*;

public interface SelectionSchedules extends JpaRepository<SelectionSchedule,Integer> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from SelectionSchedule s where s.id=1")
    SelectionSchedule locked();
}
