import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Picker } from "@react-native-picker/picker";
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { router } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { supabase } from "../../lib/supabase";
import { fetchTkgmPublicParcelAtCoordinate, type TkgmPublicParcel } from "../../services/tkgmPublic";
import { buildOfficialEk8Html, type Ek8Source } from "../../services/ek8Template";

type Point = {
  latitude: number;
  longitude: number;
  accuracy: number;
  photo_uri: string;
  captured_at: string;
};

type LocationKey = "city" | "district" | "village" | "adaNo" | "parcelNo";
type FormKey =
  | LocationKey
  | "producerTc"
  | "producerName"
  | "fatherName"
  | "birthDate"
  | "unitNo"
  | "area"
  | "crop"
  | "type"
  | "coverMaterial"
  | "cultivationMethod"
  | "productionMaterial"
  | "plantingDate"
  | "harvestDate"
  | "productionAmount";
type FormData = Record<FormKey, string>;

const LOCATION_KEYS: LocationKey[] = ["city", "district", "village", "adaNo", "parcelNo"];
const LOCATION_FIELDS: { key: LocationKey; label: string }[] = [
  { key: "city", label: "İl" },
  { key: "district", label: "İlçe" },
  { key: "village", label: "Köy / Mahalle" },
  { key: "adaNo", label: "Ada No" },
  { key: "parcelNo", label: "Parsel No" },
];
const MANUAL_FIELDS: {
  key: Exclude<FormKey, LocationKey>;
  label: string;
  keyboardType?: "default" | "number-pad" | "decimal-pad";
}[] = [
  { key: "producerTc", label: "T.C. Kimlik / Vergi Kimlik No", keyboardType: "number-pad" },
  { key: "producerName", label: "Üretici adı soyadı" },
  { key: "fatherName", label: "Baba adı" },
  { key: "birthDate", label: "Doğum tarihi" },
  { key: "unitNo", label: "Ünite no" },
  { key: "area", label: "Ünite alanı (m²)", keyboardType: "decimal-pad" },
  { key: "crop", label: "Ürün" },
  { key: "type", label: "Tipi" },
  { key: "coverMaterial", label: "Örtü malzemesi" },
  { key: "cultivationMethod", label: "Yetiştiricilik yöntemi (topraklı / topraksız)" },
  { key: "productionMaterial", label: "Üretim materyali (tohum / fide / fidan / misel / diğer)" },
  { key: "plantingDate", label: "Ekim / dikim tarihi" },
  { key: "harvestDate", label: "Hasat başlangıç tarihi" },
  { key: "productionAmount", label: "Üretim miktarı (kg / adet)", keyboardType: "decimal-pad" },
];

const EMPTY_FORM: FormData = {
  city: "",
  district: "",
  village: "",
  adaNo: "",
  parcelNo: "",
  producerTc: "",
  producerName: "",
  fatherName: "",
  birthDate: "",
  unitNo: "",
  area: "",
  crop: "",
  type: "",
  coverMaterial: "",
  cultivationMethod: "",
  productionMaterial: "",
  plantingDate: "",
  harvestDate: "",
  productionAmount: "",
};

function exifCoordinate(value: unknown, reference: unknown): number | null {
  const parts = Array.isArray(value) ? value : String(value ?? "").split(/[;,\s]+/).filter(Boolean);
  if (!parts.length || parts.length > 3) return null;
  const numbers = parts.map((part) => {
    if (typeof part === "number") return part;
    const [numerator, denominator] = String(part).split("/").map(Number);
    if (Number.isFinite(numerator) && Number.isFinite(denominator)) {
      return denominator ? numerator / denominator : NaN;
    }
    return Number(part);
  });
  if (numbers.some((part) => !Number.isFinite(part))) return null;
  const decimal = numbers[0] + (numbers[1] || 0) / 60 + (numbers[2] || 0) / 3600;
  const ref = String(reference ?? "").trim().toUpperCase();
  const signed = ref === "S" || ref === "W" ? -decimal : decimal;
  return Number.isFinite(signed) ? signed : null;
}

function getLocationOptions(
  parcels: TkgmPublicParcel[],
  key: LocationKey,
  values: FormData,
) {
  const keyIndex = LOCATION_KEYS.indexOf(key);
  const matches = parcels.filter((parcel) =>
    LOCATION_KEYS.slice(0, keyIndex).every((parentKey) => {
      const selected = values[parentKey];
      return !selected || parcel[parentKey] === selected;
    }),
  );
  return [...new Set(matches.map((parcel) => parcel[key]).filter(Boolean))];
}

export default function DetectionReportScreen() {
  const [data, setData] = useState<FormData>(EMPTY_FORM);
  const [points, setPoints] = useState<Point[]>([]);
  const [parcels, setParcels] = useState<TkgmPublicParcel[]>([]);
  const [lookupMessage, setLookupMessage] = useState("");
  const [busy, setBusy] = useState(false);

  function updateField(key: FormKey, value: string) {
    setData((current) => ({ ...current, [key]: value }));
  }

  function selectLocation(key: LocationKey, value: string) {
    setData((current) => {
      const next = { ...current, [key]: value };
      const keyIndex = LOCATION_KEYS.indexOf(key);
      LOCATION_KEYS.slice(keyIndex + 1).forEach((dependentKey) => {
        next[dependentKey] = "";
      });
      return next;
    });
  }

  async function capturePoint() {
    if (points.length >= 8) {
      Alert.alert("En fazla 8 nokta", "Ek-8 tutanağı için en fazla 8 koordinat fotoğrafı eklenebilir.");
      return;
    }

    setBusy(true);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) throw new Error("Fotoğraf için kamera izni gerekli.");
      const gpsPermission = await Location.requestForegroundPermissionsAsync();
      if (!gpsPermission.granted) throw new Error("Koordinat almak için konum izni gerekli.");

      const photo = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        quality: 0.82,
        exif: true,
      });
      const asset = photo.assets?.[0];
      if (photo.canceled || !asset?.uri) return;

      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      if (
        !Number.isFinite(position.coords.latitude) ||
        !Number.isFinite(position.coords.longitude) ||
        position.coords.accuracy === null ||
        position.coords.accuracy > 30
      ) {
        throw new Error("GPS doğruluğu 30 metrenin dışında. Daha iyi GPS sinyali olan bir yerde tekrar deneyin.");
      }

      const exif = asset.exif as Record<string, unknown> | null | undefined;
      const photoLatitude = exifCoordinate(exif?.GPSLatitude, exif?.GPSLatitudeRef);
      const photoLongitude = exifCoordinate(exif?.GPSLongitude, exif?.GPSLongitudeRef);
      const hasPhotoCoordinates = photoLatitude !== null && photoLongitude !== null;
      const latitude = hasPhotoCoordinates ? photoLatitude : position.coords.latitude;
      const longitude = hasPhotoCoordinates ? photoLongitude : position.coords.longitude;
      if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        throw new Error("Fotoğraftaki GPS koordinatı geçersiz. Fotoğrafı yeniden çekin.");
      }

      const point: Point = {
        latitude,
        longitude,
        accuracy: position.coords.accuracy,
        photo_uri: asset.uri,
        captured_at: new Date().toISOString(),
      };
      setPoints((current) => [...current, point]);
      setLookupMessage("Koordinat kaydedildi; TKGM parsel bilgisi aranıyor.");

      try {
        const parcel = await fetchTkgmPublicParcelAtCoordinate(latitude, longitude);
        setParcels((current) =>
          current.some((item) => item.tkgmParcelId === parcel.tkgmParcelId)
            ? current
            : [...current, parcel],
        );
        setData((current) => ({
          ...current,
          city: current.city || parcel.city,
          district: current.district || parcel.district,
          village: current.village || parcel.village,
          adaNo: current.adaNo || parcel.adaNo,
          parcelNo: current.parcelNo || parcel.parcelNo,
        }));
        setLookupMessage("Parsel bilgileri koordinattan bulundu. TKGM kamu verisi yaklaşık konum hassasiyetindedir; bilgileri kontrol edin.");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Parsel bilgisi bulunamadı.";
        setLookupMessage(`Koordinat kaydedildi, parsel bilgisi bulunamadı: ${message}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Fotoğraf veya koordinat alınamadı.";
      Alert.alert("Koordinat alınamadı", message);
    } finally {
      setBusy(false);
    }
  }

  async function createReport() {
    setBusy(true);
    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();
      if (userError) throw userError;
      if (!user) throw new Error("Oturum bulunamadı.");

      const reportId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const photoUrls = await Promise.all(
        points.map(async (point, index) => {
          const photoFile = new File(point.photo_uri);
          if (!photoFile.exists) throw new Error(`Fotoğraf dosyası bulunamadı: ${index + 1}`);
          const path = `${user.id}/standalone-detection/${reportId}-${index}.jpg`;
          const upload = await supabase.storage.from("task-evidence").upload(path, photoFile, {
            contentType: "image/jpeg",
            upsert: false,
          });
          if (upload.error) throw upload.error;
          return supabase.storage.from("task-evidence").getPublicUrl(upload.data.path).data.publicUrl;
        }),
      );

      const coordinatePoints = points.map(({ latitude, longitude }) => ({ latitude, longitude }));
      const reportData = { ...data, photo_urls: photoUrls };
      const saved = await supabase
        .from("standalone_detection_reports")
        .insert({
          created_by: user.id,
          report_data: reportData,
          coordinate_points: coordinatePoints,
        })
        .select("id")
        .single();
      if (saved.error) throw saved.error;

      const ek8Source: Ek8Source = {
        ...data,
        detectionDate: new Date().toISOString(),
        detectionNo: "",
        parcelPolygon: [],
        greenhousePolygon: coordinatePoints,
        greenhouseCoordinatePoints: coordinatePoints,
      };
      const pdf = await Print.printToFileAsync({ html: buildOfficialEk8Html(ek8Source) });
      await Sharing.shareAsync(pdf.uri, {
        mimeType: "application/pdf",
        UTI: ".pdf",
        dialogTitle: "Ek-8 tespit raporunu paylaş",
      });
      router.back();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Rapor oluşturulamadı.";
      Alert.alert("Rapor oluşturulamadı", message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.kicker}>BAĞIMSIZ RAPOR HİZMETİ</Text>
      <Text style={styles.title}>Ek-8 · Tespit raporu</Text>
      <Text style={styles.copy}>
        Bilgiler isteğe bağlıdır. İl, ilçe, mahalle, ada ve parsel; çekilen fotoğrafın GPS koordinatından
        bulunabilir. Diğer alanları isterseniz elle doldurun.
      </Text>

      <View style={styles.card}>
        <Text style={styles.section}>Parsel bilgileri</Text>
        {LOCATION_FIELDS.map(({ key, label }) => {
          const availableOptions = getLocationOptions(parcels, key, data);
          const options = data[key] && !availableOptions.includes(data[key])
            ? [data[key], ...availableOptions]
            : availableOptions;
          return (
            <View key={key} style={styles.fieldGroup}>
              <Text style={styles.label}>{label}</Text>
              {options.length ? (
                <Picker
                  selectedValue={data[key]}
                  onValueChange={(value) => selectLocation(key, String(value))}
                  style={styles.picker}
                  dropdownIconColor="white"
                >
                  <Picker.Item label="Seçiniz (isteğe bağlı)" value="" color="#94a3b8" />
                  {options.map((option) => (
                    <Picker.Item key={option} label={option} value={option} color="#0f172a" />
                  ))}
                </Picker>
              ) : (
                <TextInput
                  style={styles.input}
                  placeholder={`${label} (isteğe bağlı)`}
                  placeholderTextColor="#94a3b8"
                  value={data[key]}
                  onChangeText={(value) => updateField(key, value)}
                />
              )}
            </View>
          );
        })}
        {lookupMessage ? <Text style={styles.lookupMessage}>{lookupMessage}</Text> : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Ek-8 tespit kalemleri</Text>
        {MANUAL_FIELDS.map(({ key, label, keyboardType }) => (
          <TextInput
            key={key}
            style={styles.input}
            placeholder={`${label} (isteğe bağlı)`}
            placeholderTextColor="#94a3b8"
            value={data[key]}
            onChangeText={(value) => updateField(key, value)}
            keyboardType={keyboardType || "default"}
          />
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Fotoğraf ve koordinat (isteğe bağlı)</Text>
        <Text style={styles.copy}>Kaydedilen fotoğraf/koordinat: {points.length}/8</Text>
        {points.map((point, index) => (
          <Text key={point.captured_at} style={styles.point}>
            {String.fromCharCode(65 + index)} · {point.latitude.toFixed(6)}, {point.longitude.toFixed(6)} · ±
            {Math.round(point.accuracy)} m
          </Text>
        ))}
        <Pressable
          style={styles.secondary}
          onPress={capturePoint}
          disabled={busy || points.length >= 8}
        >
          {busy ? (
            <ActivityIndicator color="white" />
          ) : (
            <>
              <MaterialCommunityIcons name="camera-marker-outline" size={20} color="white" />
              <Text style={styles.secondaryText}>Fotoğraf çek ve koordinattan parsel bul</Text>
            </>
          )}
        </Pressable>
      </View>

      <Pressable style={styles.primary} onPress={createReport} disabled={busy}>
        <Text style={styles.primaryText}>{busy ? "Rapor hazırlanıyor..." : "Raporu oluştur ve PDF paylaş"}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#020617" },
  content: { padding: 18, paddingBottom: 40, gap: 14 },
  kicker: { color: "#86efac", fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  title: { color: "white", fontSize: 24, fontWeight: "900" },
  copy: { color: "#cbd5e1", lineHeight: 20 },
  card: {
    padding: 16,
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 12,
    gap: 10,
  },
  section: { color: "white", fontSize: 16, fontWeight: "900" },
  fieldGroup: { gap: 4 },
  label: { color: "#cbd5e1", fontSize: 13, fontWeight: "700" },
  picker: { color: "white", backgroundColor: "#111c30" },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: "#334155",
    borderRadius: 8,
    paddingHorizontal: 12,
    color: "white",
    backgroundColor: "#111c30",
  },
  lookupMessage: { color: "#bbf7d0", fontSize: 12, lineHeight: 18 },
  point: { color: "#bbf7d0", fontSize: 12 },
  secondary: {
    minHeight: 48,
    backgroundColor: "#1e3a8a",
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  secondaryText: { color: "white", fontWeight: "800" },
  primary: {
    minHeight: 52,
    backgroundColor: "#86efac",
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryText: { color: "#052e16", fontWeight: "900" },
});
