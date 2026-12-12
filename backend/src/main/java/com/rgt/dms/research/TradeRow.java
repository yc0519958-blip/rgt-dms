package com.rgt.dms.research;
import jakarta.persistence.*;
import java.time.LocalDate;

@Entity
@Table(indexes=@Index(name="idx_trade_day", columnList="kind,tradeDay"))
class TradeRow {
    @Id String rowKey;
    @Version Long version;
    String kind;
    LocalDate tradeDay;
    @Column(columnDefinition="text") String payload;
}
