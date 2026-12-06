package com.fittrack.nutrition;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;

/**
 * Barcode lookup against the shared food catalog. Scanning happens on the device
 * (browser BarcodeDetector or manual entry); this answers "which catalog food is this
 * code?" and nothing more — no nutrition is ever invented for an unknown code.
 */
@RestController
@RequestMapping("/api/v1/foods")
public class BarcodeController {

    private final JdbcTemplate jdbc;

    public BarcodeController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping("/barcode/{code}")
    public Map<String, Object> byBarcode(@PathVariable String code) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select id,name,category,serving_size,serving_unit,calories,protein_g,carbs_g,"
                        + "fat_g,fiber_g,sugar_g,sodium_mg,source,barcode from foods where barcode=?",
                code.trim());
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No food found for that barcode");
        }
        return rows.get(0);
    }
}
