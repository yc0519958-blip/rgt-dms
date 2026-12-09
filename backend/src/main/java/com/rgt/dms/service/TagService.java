package com.rgt.dms.service;

import com.rgt.dms.domain.entity.Tag;
import com.rgt.dms.repository.TagRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
public class TagService {

    private final TagRepository tagRepository;

    public TagService(TagRepository tagRepository) {
        this.tagRepository = tagRepository;
    }

    public List<Tag> list() {
        return tagRepository.findAll();
    }

    @Transactional
    public Tag create(String name, String color) {
        tagRepository.findByName(name).ifPresent(t -> {
            throw new IllegalArgumentException("标签已存在");
        });
        Tag tag = new Tag();
        tag.setName(name);
        tag.setColor(color == null ? "#2F6FED" : color);
        return tagRepository.save(tag);
    }
}
