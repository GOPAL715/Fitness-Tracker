package com.fittrack.scanner;

import com.fittrack.ai.AiErrorCategory;
import com.fittrack.ai.AiProvider;
import com.fittrack.ai.AiProviderException;
import com.fittrack.ai.AiUsageService;
import com.fittrack.nutrition.NutritionCalculator;
import com.fittrack.nutrition.NutritionCalculator.FoodNutrition;
import com.fittrack.nutrition.NutritionCalculator.Portion;
import com.fittrack.scanner.ScannerController.ConfirmRequest;
import com.fittrack.scanner.ScannerController.ItemCorrection;
import com.fittrack.storage.PrivateObjectStorage;
import com.fittrack.storage.PrivateObjectStorage.StoredObject;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import java.util.stream.IntStream;

@Service
public class ScannerService {
    static final long MAX_BYTES = 8L * 1024 * 1024;
    private final JdbcTemplate jdbc;
    private final PrivateObjectStorage storage;
    private final AiProvider ai;
    private final AiUsageService usage;
    private final NutritionCalculator nutrition;
    private final com.fittrack.billing.EntitlementService entitlements;

    public ScannerService(JdbcTemplate jdbc, PrivateObjectStorage storage, AiProvider ai,
                          AiUsageService usage, NutritionCalculator nutrition,
                          com.fittrack.billing.EntitlementService entitlements) {
        this.jdbc = jdbc; this.storage = storage; this.ai = ai; this.usage = usage; this.nutrition = nutrition;
        this.entitlements = entitlements;
    }

    @Transactional
    public ScanView create(MultipartFile file, String principal) {
        UUID user = user(principal);
        if (file == null || file.isEmpty()) throw bad("A non-empty file is required");
        if (file.getSize() > MAX_BYTES) throw bad("Image must not exceed 8 MB");
        String declared = file.getContentType();
        if (!Set.of("image/jpeg", "image/png", "image/webp").contains(declared)) throw bad("Unsupported image media type");
        byte[] bytes;
        try { bytes = file.getBytes(); } catch (Exception e) { throw bad("Image could not be read"); }
        String detected = detect(bytes);
        if (detected == null || !detected.equals(declared)) throw bad("File content does not match its declared image type");
        entitlements.assertScanAllowed(user);
        StoredObject stored;
        try { stored = storage.put(user.toString(), new ByteArrayInputStream(bytes), detected); }
        catch (Exception e) { throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Image could not be stored", e); }
        UUID id = UUID.randomUUID();
        try {
            jdbc.update("INSERT INTO food_scans(id,user_id,status,model,image_path,error,created_at) VALUES (?,?,?,?,?,?,now())",
                id, user, "processing", null, stored.key(), null);
        } catch (RuntimeException e) {
            try { storage.delete(user.toString(), stored.key()); } catch (Exception ignored) { }
            throw e;
        }
        String failureCode = null;
        try {
            AiUsageService.Attempt attempt = usage.start(principal, "food_scan");
            try {
                AiProvider.FoodAnalysis result = ai.analyzeFood(bytes, detected);
                for (AiProvider.FoodItem item : result.items()) insertItem(id, item, user);
                jdbc.update("UPDATE food_scans SET status='completed',model=?,error=NULL WHERE id=? AND user_id=?", result.model(), id, user);
                usage.success(attempt, result.usage(), result.model());
            } catch (RuntimeException e) {
                usage.failure(attempt, e, null);
                // Only a closed set of safe messages and codes leaves this method. Provider response
                // bodies, credentials and exception text are never persisted or shown to the browser.
                failureCode = e instanceof AiProviderException p ? p.category() : null;
                jdbc.update("UPDATE food_scans SET status='failed',error=? WHERE id=? AND user_id=?",
                        safeMessage(e), id, user);
            }
        } catch (AiUsageService.QuotaExceededException e) {
            usage.quotaRejected(principal, "food_scan", "quota");
            jdbc.update("UPDATE food_scans SET status='failed',error=? WHERE id=? AND user_id=?", "AI request limit exceeded", id, user);
            // The scan row was written before the quota check and rolls back with this exception;
            // remove the stored image too so a rejected request leaves no orphaned object.
            try { storage.delete(user.toString(), stored.key()); }
            catch (Exception ignored) { }
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "AI request limit exceeded");
        }
        ScanView view = get(id, user.toString());
        return failureCode == null ? view : new ScanView(view.id(), view.status(), view.model(),
                view.mealId(), view.error(), failureCode, view.createdAt(), view.items(),
                view.totalCalories(), view.totalProteinG(), view.totalCarbsG(), view.totalFatG());
    }

    public List<ScanView> list(String principal) {
        UUID user = user(principal);
        return jdbc.query("SELECT * FROM food_scans WHERE user_id=? ORDER BY created_at DESC LIMIT 100", (rs, n) -> view(rs.getObject("id", UUID.class), user), user);
    }
    public ScanView get(UUID id, String principal) {
        UUID user = user(principal);
        return jdbc.query("SELECT * FROM food_scans WHERE id=? AND user_id=?", (rs, n) -> view(rs.getObject("id", UUID.class), user), id, user).stream().findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Food scan not found"));
    }

    @Transactional
    public ScanView correct(UUID id, String principal, List<ItemCorrection> corrections) {
        UUID user = user(principal);
        ScanView scan = get(id, principal);
        if (!"completed".equals(scan.status())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Only completed scans can be corrected");
        for (ItemCorrection c : corrections) {
            String name = c.name() == null ? null : c.name().trim();
            FoodMatch m = c.foodId() == null ? (name == null ? null : match(name, user)) : byId(c.foodId(), user);
            // An id the client believes exists must fail loudly. Falling back to an unmatched row
            // silently stored zero nutrition for a food the user thought they had selected.
            if (c.foodId() != null && m == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Food not found");
            if (name == null && m == null) throw bad("A corrected name or foodId is required");
            if (name == null) name = jdbc.queryForObject("SELECT name FROM foods WHERE id=?", String.class, m.id());
            // Zeroed first, then recomputed from the canonical calculator, so a correction can never
            // leave a stale total behind for a food that was swapped out.
            if (jdbc.update("UPDATE food_scan_items SET food_id=?,food_name=?,confirmed_grams=?,user_edited=true,calories=0,protein_g=0,carbs_g=0,fat_g=0,fiber_g=0,sugar_g=0,sodium_mg=0 WHERE id=? AND scan_id=?", m == null ? null : m.id(), name, c.grams(), c.itemId(), id) == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Food scan item not found");
            if (m != null) {
                Portion p = NutritionCalculator.forGrams(m.nutrition(), c.grams());
                jdbc.update("UPDATE food_scan_items SET calories=?,protein_g=?,carbs_g=?,fat_g=?,fiber_g=?,sugar_g=?,sodium_mg=? WHERE id=?", p.calories(), p.proteinG(), p.carbsG(), p.fatG(), p.fiberG(), p.sugarG(), p.sodiumMg(), c.itemId());
            }
        }
        return get(id, principal);
    }

    /**
     * Removes one detected item from a completed scan.
     *
     * <p>The review UI used to remove an item locally only, so confirmation still inserted it into
     * the meal from the server's rows. Deleting server-side here keeps the review and the stored
     * meal in agreement.
     */
    @Transactional
    public void removeItem(UUID scanId, String principal, UUID itemId) {
        ScanView scan = get(scanId, principal);
        if (!"completed".equals(scan.status()))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Only completed scans can be corrected");
        if (jdbc.update("DELETE FROM food_scan_items WHERE id=? AND scan_id=?", itemId, scanId) == 0)
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Food scan item not found");
    }

    @Transactional
    public ScanView confirm(UUID id, String principal, ConfirmRequest request) {
        UUID user = user(principal);
        ScanView scan = get(id, principal);
        if (!"completed".equals(scan.status())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Scan is not ready for confirmation");
        if (scan.items().isEmpty()) throw bad("A scan must contain at least one food item");
        UUID meal = UUID.randomUUID();
        LocalDate date = request.mealDate() == null ? LocalDate.now() : request.mealDate();
        String mealType = request.mealType() == null ? "SNACK" : request.mealType().trim().toUpperCase(Locale.ROOT);
        if (!Set.of("BREAKFAST", "LUNCH", "DINNER", "SNACK").contains(mealType)) throw bad("Invalid meal type");
        // fiber_g is written on the item and folded into the meal by the same recompute every other
        // meal uses. It used to be omitted from this insert, so every scanned meal reported zero
        // fiber while the same food entered manually reported its real value. The meal totals are
        // derived from the catalog rather than copied from the scan summary, so the two cannot drift.
        jdbc.update("INSERT INTO meals(id,user_id,meal_date,meal_type,name,source,calories,protein_g,carbs_g,fat_g,fiber_g) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            meal, user, date, mealType, request.mealName() == null ? "Scanned meal" : request.mealName().trim(), "food_scan", NutritionCalculator.Portion.zero().calories(), NutritionCalculator.Portion.zero().proteinG(), NutritionCalculator.Portion.zero().carbsG(), NutritionCalculator.Portion.zero().fatG(), NutritionCalculator.Portion.zero().fiberG());
        for (ItemView item : scan.items()) jdbc.update("INSERT INTO meal_items(id,meal_id,food_id,food_name,quantity,grams,calories,protein_g,carbs_g,fat_g,fiber_g,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,'food_scan')",
            UUID.randomUUID(), meal, item.foodId(), item.name(), item.grams(), item.grams(), item.calories(), item.proteinG(), item.carbsG(), item.fatG(), item.fiberG());
        nutrition.recomputeMeal(meal);
        int changed = jdbc.update("UPDATE food_scans SET status='confirmed',meal_id=? WHERE id=? AND user_id=? AND status='completed'", meal, id, user);
        if (changed != 1) throw new ResponseStatusException(HttpStatus.CONFLICT, "Scan was already confirmed");
        return get(id, principal);
    }

    @Transactional
    public void delete(UUID id, String principal) {
        UUID user = user(principal);
        String key;
        try { key = jdbc.queryForObject("SELECT image_path FROM food_scans WHERE id=? AND user_id=?", String.class, id, user); }
        catch (EmptyResultDataAccessException e) { throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Food scan not found"); }
        jdbc.update("DELETE FROM food_scans WHERE id=? AND user_id=?", id, user);
        try { storage.delete(user.toString(), key); }
        catch (Exception e) { throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Stored image could not be removed", e); }
    }

    static String detect(byte[] b) {
        if (b != null && b.length >= 3 && (b[0]&255)==255 && (b[1]&255)==216 && (b[2]&255)==255) return "image/jpeg";
        byte[] png={(byte)137,80,78,71,13,10,26,10};
        if (b != null && b.length >= 8 && IntStream.range(0,8).noneMatch(i->b[i]!=png[i])) return "image/png";
        if (b != null && b.length >= 12 && b[0]=='R'&&b[1]=='I'&&b[2]=='F'&&b[3]=='F'&&b[8]=='W'&&b[9]=='E'&&b[10]=='B'&&b[11]=='P') return "image/webp";
        return null;
    }
    private void insertItem(UUID scanId, AiProvider.FoodItem item, UUID user) {
        if (item == null || item.name() == null || item.name().isBlank() || item.name().trim().length() > 160 || !Double.isFinite(item.grams()) || item.grams() < 1 || item.grams() > 5000 || !Double.isFinite(item.confidence()) || item.confidence() < 0 || item.confidence() > 1) throw bad("Invalid food detection");
        FoodMatch m=match(item.name(), user); BigDecimal grams=BigDecimal.valueOf(item.grams());
        // One canonical per-100g calculation for the item. An unmatched food contributes zero rather
        // than being guessed at, and the user is prompted to correct it before the meal is saved.
        Portion p = m==null ? Portion.zero() : NutritionCalculator.forGrams(m.nutrition(), grams);
        jdbc.update("INSERT INTO food_scan_items(id,scan_id,food_id,food_name,estimated_grams,confirmed_grams,confidence,calories,protein_g,carbs_g,fat_g,fiber_g,sugar_g,sodium_mg,user_edited) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,false)",
            UUID.randomUUID(),scanId,m==null?null:m.id(),item.name().trim(),grams,grams,BigDecimal.valueOf(item.confidence()),
            p.calories(),p.proteinG(),p.carbsG(),p.fatG(),p.fiberG(),p.sugarG(),p.sodiumMg());
    }
    private FoodMatch byId(UUID id, UUID user) {
        FoodNutrition n = nutrition.readFood(id, user);
        return n == null ? null : new FoodMatch(id, n);
    }
    // Resolves a detected name through the indexed generated column. The previous form applied
    // lower(trim(name)) to the column itself, which cannot use an index and scanned the whole
    // catalog once per detected item. Matching is scoped to the scan owner's visible foods
    // (shared catalog plus their own custom foods, V24).
    private FoodMatch match(String name, UUID user) {
        UUID id = nutrition.findFoodIdByName(name, user);
        return id == null ? null : byId(id, user);
    }
    private static BigDecimal n(java.sql.ResultSet r,String c)throws java.sql.SQLException{BigDecimal v=r.getBigDecimal(c);return v==null?BigDecimal.ZERO:v;}
    private static BigDecimal scale(BigDecimal v){return v.setScale(2,RoundingMode.HALF_UP);}
    private ScanView view(UUID id,UUID user){return jdbc.query("SELECT * FROM food_scans WHERE id=? AND user_id=?",(rs,n)->{
        List<ItemView> items=jdbc.query("SELECT * FROM food_scan_items WHERE scan_id=? ORDER BY id",(ir,row)->new ItemView(ir.getObject("id",UUID.class),ir.getObject("food_id",UUID.class),ir.getString("food_name"),ir.getBigDecimal("confirmed_grams"),ir.getBigDecimal("confidence"),ir.getBigDecimal("calories"),ir.getBigDecimal("protein_g"),ir.getBigDecimal("carbs_g"),ir.getBigDecimal("fat_g"),ir.getBigDecimal("fiber_g"),ir.getBigDecimal("sugar_g"),ir.getBigDecimal("sodium_mg"),ir.getBoolean("user_edited")),id);
        BigDecimal[] totals=new BigDecimal[4]; for(ItemView i:items){totals[0]=add(totals[0],i.calories());totals[1]=add(totals[1],i.proteinG());totals[2]=add(totals[2],i.carbsG());totals[3]=add(totals[3],i.fatG());}
        TimestampHolder created=new TimestampHolder(rs.getTimestamp("created_at"));
        return new ScanView(id,rs.getString("status"),rs.getString("model"),rs.getObject("meal_id",UUID.class),rs.getString("error"),null,created.value,items,scale(nz(totals[0])),scale(nz(totals[1])),scale(nz(totals[2])),scale(nz(totals[3])));
    },id,user).stream().findFirst().orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND,"Food scan not found"));}
    private static BigDecimal add(BigDecimal a,BigDecimal b){return nz(a).add(nz(b));} private static BigDecimal nz(BigDecimal v){return v==null?BigDecimal.ZERO:v;}
    private static UUID user(String p){if(p==null)throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);try{return UUID.fromString(p);}catch(Exception e){throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);}}
    private static ResponseStatusException bad(String m){return new ResponseStatusException(HttpStatus.BAD_REQUEST,m);}

    /**
     * Maps an AI failure to one of the fixed, user-safe messages in {@link AiErrorCategory}.
     * A non-AI exception is deliberately reduced to a generic message: its text may contain internal
     * details that must never reach storage or the browser.
     */
    private static String safeMessage(Exception e) {
        if (e instanceof AiProviderException p) {
            for (AiErrorCategory category : AiErrorCategory.values()) {
                if (category.code().equals(p.category())) return category.userMessage();
            }
            return AiErrorCategory.UNAVAILABLE.userMessage();
        }
        return "Food analysis failed";
    }
    private record FoodMatch(UUID id,FoodNutrition nutrition) {}
    private static class TimestampHolder{final Instant value;TimestampHolder(java.sql.Timestamp t){value=t.toInstant();}}
    public record ItemView(UUID id,UUID foodId,String name,BigDecimal grams,BigDecimal confidence,BigDecimal calories,BigDecimal proteinG,BigDecimal carbsG,BigDecimal fatG,BigDecimal fiberG,BigDecimal sugarG,BigDecimal sodiumMg,boolean userEdited){}
    /** {@code errorCode} is a safe, closed-set category; it is present only on the immediate response. */
    public record ScanView(UUID id,String status,String model,UUID mealId,String error,String errorCode,Instant createdAt,List<ItemView> items,BigDecimal totalCalories,BigDecimal totalProteinG,BigDecimal totalCarbsG,BigDecimal totalFatG){}
}