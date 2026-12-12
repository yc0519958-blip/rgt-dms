package com.rgt.dms.research;
import java.time.LocalDate;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

interface TradeRows extends JpaRepository<TradeRow,String> {
    List<TradeRow> findByKindAndTradeDayBetween(String kind,LocalDate start,LocalDate end);
}
