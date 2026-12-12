package com.rgt.dms.security;
import org.springframework.data.jpa.repository.*;
import java.util.*;
import jakarta.persistence.LockModeType;

interface ExtensionDevices extends JpaRepository<ExtensionDevice,String> {
    Optional<ExtensionDevice> findByDigest(String digest);
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select d from ExtensionDevice d where d.digest=:digest")
    Optional<ExtensionDevice> lockCode(String digest);
    List<ExtensionDevice> findByOwnerId(Long ownerId);
}
