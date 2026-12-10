package com.rgt.dms.service;

import com.rgt.dms.dto.CandidateSelectionMatrixResponse;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import javax.imageio.ImageIO;
import java.nio.file.Path;
import java.nio.file.Files;
import java.util.ArrayList;
import static org.junit.jupiter.api.Assertions.*;

class CandidateSelectionMatrixRendererTest {
    @TempDir Path temp;

    @Test
    void tailMatrixHasOnlyActualCellsAndMarksMissingImage() throws Exception {
        var cells = new ArrayList<CandidateSelectionMatrixResponse.Cell>();
        for (int i = 1; i <= 7; i++) {
            var cell = new CandidateSelectionMatrixResponse.Cell();
            cell.setId(8500L + i);
            cell.setLabel(String.format("%02d · RG-%07d", i, cell.getId()));
            cells.add(cell); // No source images: renderer must explicitly flag all seven.
        }
        var file = temp.resolve("group-1.png");
        new CandidateSelectionMatrixRenderer().renderGroup(file, 2, 6, cells, "Selection matrix");
        var image = ImageIO.read(file.toFile());
        assertEquals(3408, image.getWidth());
        assertEquals(1500, image.getHeight());
        assertTrue(cells.stream().allMatch(CandidateSelectionMatrixResponse.Cell::isMissingImage));
        // Cell 08 is empty: pure canvas background, not a fake numbered card.
        assertEquals(image.getRGB(0, 0), image.getRGB(24 + 560 + 40, 96 + 690 + 40));
        var svg = Files.readString(temp.resolve("group-1.svg"));
        assertTrue(svg.contains("07 · RG-0008507"));
        assertFalse(svg.contains("08 ·"));
        assertTrue(svg.contains("IMAGE UNAVAILABLE"));
    }
}
