package com.rgt.dms.research;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.common.ApiResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.*;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController @RequestMapping("/api/trade") @RequiredArgsConstructor
public class TradeController {
    private final TradeRows rows;
    private final ObjectMapper json;
    public record Entry(@NotNull LocalDate day, @NotNull @Pattern(regexp="[A-Z0-9]{10}") String asin,
                        @NotNull @Size(max=80) String family,
                        @NotNull @Size(max=16) List<@NotNull @DecimalMin("-100000000") @DecimalMax("100000000") Double> numbers) {}
    public record Batch(@NotEmpty @Size(max=1000) List<@Valid @NotNull Entry> items) {}
    static void validate(String kind,Entry e) {
        var n=e.numbers;
        if(e.day.isAfter(LocalDate.now(ZoneId.of("Pacific/Kiritimati"))) || n.stream().anyMatch(x->!Double.isFinite(x)))
            throw new IllegalArgumentException(e.asin+" 日期或数字错误");
        boolean ok=switch(kind) {
            case "sales" -> n.size()==6 && n.subList(0,5).stream().allMatch(x->x>=0 && x==Math.floor(x))
                && n.get(2)<=n.get(1) && n.get(2)<=n.get(3) && n.get(4)<=n.get(3);
            case "quote" -> n.size()==12 && n.stream().allMatch(x->x>=0)
                && n.get(0)>0 && n.get(1)>0 && n.get(3)>0 && n.get(4)>0 && n.get(5)>0 && n.get(6)>0
                && n.get(7)>0 && n.get(9)>0 && n.get(10)>0 && (n.get(8)>0 || n.get(11)>0);
            default -> false;
        };
        if(!ok) throw new IllegalArgumentException(e.asin+" 请检查列数、包装参数、运费或成交统计");
    }
    @PostMapping("/{kind}") @Transactional
    public ApiResponse<?> save(@PathVariable String kind,@RequestBody @Valid Batch batch) {
        var unique=new HashSet<String>();
        for(var e:batch.items) {
            validate(kind,e);
            String id=kind+":"+e.asin+":"+e.day;
            if(!unique.add(id)) throw new IllegalArgumentException("同批有重复日期与 ASIN "+e.asin);
            var row=rows.findById(id).orElseGet(TradeRow::new);
            row.rowKey=id; row.kind=kind; row.tradeDay=e.day;
            try { row.payload=json.writeValueAsString(e); }
            catch(Exception ex){ throw new IllegalArgumentException("记录无法保存"); }
            rows.save(row);
        }
        return ApiResponse.ok(unique.size());
    }
    public record Pick(@NotNull @Pattern(regexp="[A-Z0-9]{10}") String asin, @NotNull @Size(max=80) String family) {}
    public record Picks(@NotEmpty @Size(max=100) List<@NotNull @Valid Pick> items) {}
    @PostMapping("/picked") @Transactional
    public ApiResponse<?> picked(@RequestBody @Valid Picks batch) {
        for(var pick:batch.items) {
            String id="picked:"+pick.asin;
            if(rows.existsById(id)) continue;
            var row=new TradeRow();
            row.rowKey=id; row.kind="picked"; row.tradeDay=LocalDate.now(ZoneId.of("Europe/Stockholm"));
            row.payload=pick.family.strip().toLowerCase(Locale.ROOT);
            rows.save(row);
        }
        return ApiResponse.ok(batch.items.size());
    }
    @DeleteMapping("/picked/{asin}") @Transactional
    public ApiResponse<?> undo(@PathVariable String asin) {
        rows.deleteById("picked:"+asin);
        return ApiResponse.ok(Map.of());
    }
    @GetMapping
    public ApiResponse<?> report(@RequestParam LocalDate end,@RequestParam int days) {
        if(days!=7 && days!=30) throw new IllegalArgumentException("仅支持 7 或 30 天");
        var picked=rows.findByKindAndTradeDayBetween("picked",LocalDate.of(2000,1,1),LocalDate.of(3000,1,1))
                .stream().map(r->new Pick(r.rowKey.substring(7),r.payload)).toList();
        return ApiResponse.ok(Map.of("picked",picked,"sales",read("sales",end.minusDays(2L*days-1),end),
                 "quotes",read("quote",end.minusDays(89),end)));
    }
    private List<Entry> read(String kind,LocalDate start,LocalDate end) {
        return rows.findByKindAndTradeDayBetween(kind,start,end).stream().map(r -> {
            try { return json.readValue(r.payload,Entry.class); }
            catch(Exception ex){ throw new IllegalStateException("记录无法读取 "+r.rowKey); }
        }).toList();
    }
}
