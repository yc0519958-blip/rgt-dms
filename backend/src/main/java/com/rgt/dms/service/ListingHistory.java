package com.rgt.dms.service;

import com.rgt.dms.domain.entity.SeenListing;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.repository.SeenListings;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.*;
import org.springframework.stereotype.Service;
import java.util.*;

@Service
@RequiredArgsConstructor
public class ListingHistory implements ApplicationRunner {
    private final SeenListings seen;
    private final EntityManager em;

    static String key(String site, String asin) {
        return ((site==null || site.isBlank() ? "US" : site.strip())+":"+asin.strip()).toUpperCase(Locale.ROOT);
    }
    boolean remember(String site,String asin) {
        String k=key(site,asin);
        if (seen.existsById(k)) return false;
        seen.save(new SeenListing(k));
        return true;
    }
    Set<String> hits(String site,Collection<String> asins) {
        var matched=new HashSet<String>();
        if(asins.isEmpty()) return matched;
        for(String k:seen.hits(asins.stream().map(a->key(site,a)).toList()))
            matched.add(k.substring(k.indexOf(':')+1));
        return matched;
    }

    @Override public void run(ApplicationArguments args) {
        // Only project keys. RAW and product identities in RGT are global per platform.
        seed("select c.id,c.site,c.referenceAsin from CandidateItem c");
        seed("select c.id,'US',c.platformProductId from RawProduct c");
        seed("select c.id,'US',c.platformProductId from Product c");
    }
    private void seed(String source) {
        long cursor=0;
        while(true) {
            var rows=em.createQuery(source+" where c.platform=:platform and c.id>:cursor order by c.id",Object[].class)
                .setParameter("platform",Platform.AMAZON).setParameter("cursor",cursor).setMaxResults(500).getResultList();
            if(rows.isEmpty()) return;
            var keys=new LinkedHashSet<String>();
            for(var row:rows) {
                cursor=(Long)row[0];
                if(row[2]!=null) keys.add(key((String)row[1],(String)row[2]));
            }
            if(!keys.isEmpty()) {
                keys.removeAll(seen.hits(keys));
                if(!keys.isEmpty()) seen.saveAll(keys.stream().map(SeenListing::new).toList());
            }
        }
    }
}
