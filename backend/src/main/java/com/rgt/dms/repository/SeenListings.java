package com.rgt.dms.repository;
import com.rgt.dms.domain.entity.SeenListing;
import org.springframework.data.jpa.repository.*;
import java.util.*;

public interface SeenListings extends JpaRepository<SeenListing,String> {
    @Query("select s.listingKey from SeenListing s where s.listingKey in :keys")
    List<String> hits(Collection<String> keys);
}
