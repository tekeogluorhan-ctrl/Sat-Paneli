/**
 * Nalburiye kategori şablonu (#118). Kaynak: Orhan'ın Nalburiye çalışma kitabındaki "Kategori Ağacı" sekmesinden ayıklanmış
 * alanlar (ham çalışma kitabı depoda değildir). Şablon yalnız kategori tanımlarını yükler: 10 ana grup, 55 mal grubu,
 * 163 harici mal grubu ve varyant ekseni adları. Model, SKU, seçenek değeri veya stok oluşturmaz. Kodlar metindir.
 * Sütunlar: Ana grup · Mal grubu kodu · Mal grubu · Harici mal grubu kodu · Harici mal grubu · Sınıf · Varyant ekseni.
 */
export const nalburiyeTemplate = {id: "nalburiye", version: "2026-12-14", name: "Nalburiye kategori şablonu"} as const;

export const nalburiyeRows = `
01 El Aletleri	0101	Pense ve Keskiler	010101	Kombine Pense	KL_PENSE	Boy
01 El Aletleri	0101	Pense ve Keskiler	010102	Yan Keski	KL_PENSE	Boy
01 El Aletleri	0101	Pense ve Keskiler	010103	Kargaburun	KL_PENSE	Boy
01 El Aletleri	0101	Pense ve Keskiler	010104	Papağan (Ayarlı) Pense	KL_PENSE	Boy
01 El Aletleri	0101	Pense ve Keskiler	010105	Kablo Soyma ve Pabuç Sıkma Pensesi	KL_PENSE	Yok (tekil ürün)
01 El Aletleri	0102	Tornavida ve Bits Uçları	010201	Tornavida	KL_TORNAVIDA	Uç tipi × Uç ölçüsü × Boy
01 El Aletleri	0102	Tornavida ve Bits Uçları	010202	İzoleli (VDE) Tornavida	KL_TORNAVIDA	Uç tipi × Uç ölçüsü × Boy
01 El Aletleri	0102	Tornavida ve Bits Uçları	010203	Bits Uçları	KL_TORNAVIDA	Uç tipi × Uç ölçüsü × Boy
01 El Aletleri	0102	Tornavida ve Bits Uçları	010204	Tornavida ve Bits Setleri	KL_SET	Yok (tekil ürün)
01 El Aletleri	0103	Anahtar ve Lokmalar	010301	Kombine (Açık-Yıldız) Anahtar	KL_ANAHTAR	Ağız ölçüsü
01 El Aletleri	0103	Anahtar ve Lokmalar	010302	Lokma ve Cırcır Kolu	KL_ANAHTAR	Tahrik ölçüsü × Ağız ölçüsü
01 El Aletleri	0103	Anahtar ve Lokmalar	010303	Alyan ve Torx Anahtar	KL_ANAHTAR	Ağız ölçüsü
01 El Aletleri	0103	Anahtar ve Lokmalar	010304	Kurbağacık (Ayarlı) Anahtar	KL_ANAHTAR	Toplam boy
01 El Aletleri	0103	Anahtar ve Lokmalar	010305	Anahtar ve Lokma Takımları	KL_SET	Yok (tekil ürün)
01 El Aletleri	0104	Çekiç ve Balyozlar	010401	Çekiç	KL_DARBE	Baş ağırlığı
01 El Aletleri	0104	Çekiç ve Balyozlar	010402	Balyoz	KL_DARBE	Baş ağırlığı
01 El Aletleri	0104	Çekiç ve Balyozlar	010403	Lastik ve Plastik Tokmak	KL_DARBE	Baş ağırlığı
01 El Aletleri	0105	Kesici El Aletleri	010501	Maket Bıçağı ve Yedek Uç	KL_KESICI	Bıçak genişliği / Boy
01 El Aletleri	0105	Kesici El Aletleri	010502	El Testeresi (Demir / Ağaç)	KL_KESICI	Bıçak genişliği / Boy
01 El Aletleri	0105	Kesici El Aletleri	010503	Sac, Tel ve Cıvata Makası	KL_KESICI	Bıçak genişliği / Boy
01 El Aletleri	0105	Kesici El Aletleri	010504	Keski ve Zımba	KL_KESICI	Bıçak genişliği / Boy
01 El Aletleri	0106	Ölçme ve Markalama	010601	Şerit Metre	KL_OLCME	Ölçüm uzunluğu
01 El Aletleri	0106	Ölçme ve Markalama	010602	Su Terazisi	KL_OLCME	Ölçüm uzunluğu
01 El Aletleri	0106	Ölçme ve Markalama	010603	Lazer Metre ve Çizgi Lazer	KL_OLCME	Yok (tekil ürün)
01 El Aletleri	0106	Ölçme ve Markalama	010604	Kumpas ve Gönye	KL_OLCME	Ölçüm uzunluğu
01 El Aletleri	0106	Ölçme ve Markalama	010605	İşaretleme (Kalem, Tebeşir İpi)	KL_OLCME	Yok (tekil ürün)
01 El Aletleri	0107	Mengene ve İşkenceler	010701	Mengene	KL_SIKMA	Açıklık / Çene genişliği
01 El Aletleri	0107	Mengene ve İşkenceler	010702	İşkence ve Hızlı Sıkıştırma	KL_SIKMA	Açıklık / Çene genişliği
01 El Aletleri	0108	Alet Saklama	010801	Takım Çantası ve Kutusu	KL_SAKLAMA	Boyut
01 El Aletleri	0108	Alet Saklama	010802	Organizer ve Vida Kutusu	KL_SAKLAMA	Yok (tekil ürün)
02 Motorlu El Aletleri	0201	Delme ve Vidalama	020101	Akülü Delme-Vidalama	KL_MAKINE + KL_MAKINE_DELME	Satış seti × Set akü kapasitesi
02 Motorlu El Aletleri	0201	Delme ve Vidalama	020102	Darbeli Matkap (Kablolu)	KL_MAKINE + KL_MAKINE_DELME	Yok (tekil ürün)
02 Motorlu El Aletleri	0201	Delme ve Vidalama	020103	Akülü Darbeli Vidalama ve Somun Sıkma	KL_MAKINE + KL_MAKINE_DELME	Satış seti × Set akü kapasitesi
02 Motorlu El Aletleri	0202	Kırıcı ve Delici	020201	Kırıcı-Delici (SDS-Plus)	KL_MAKINE + KL_MAKINE_DELME	Satış seti
02 Motorlu El Aletleri	0202	Kırıcı ve Delici	020202	Kırıcı (SDS-Max)	KL_MAKINE + KL_MAKINE_DELME	Yok (tekil ürün)
02 Motorlu El Aletleri	0203	Taşlama	020301	Avuç Taşlama (115-125 mm)	KL_MAKINE + KL_MAKINE_KESME	Satış seti
02 Motorlu El Aletleri	0203	Taşlama	020302	Büyük Taşlama (180-230 mm)	KL_MAKINE + KL_MAKINE_KESME	Yok (tekil ürün)
02 Motorlu El Aletleri	0203	Taşlama	020303	Kalıpçı Taşlama	KL_MAKINE + KL_MAKINE_KESME	Yok (tekil ürün)
02 Motorlu El Aletleri	0204	Kesme Makineleri	020401	Dekupaj Testere	KL_MAKINE + KL_MAKINE_KESME	Satış seti
02 Motorlu El Aletleri	0204	Kesme Makineleri	020402	Daire Testere	KL_MAKINE + KL_MAKINE_KESME	Satış seti
02 Motorlu El Aletleri	0204	Kesme Makineleri	020403	Tilki Kuyruğu	KL_MAKINE + KL_MAKINE_KESME	Satış seti
02 Motorlu El Aletleri	0204	Kesme Makineleri	020404	Profil Kesme Makinesi	KL_MAKINE + KL_MAKINE_KESME	Yok (tekil ürün)
02 Motorlu El Aletleri	0205	Zımpara ve Planya	020501	Titreşimli ve Eksantrik Zımpara	KL_MAKINE + KL_MAKINE_KESME	Yok (tekil ürün)
02 Motorlu El Aletleri	0205	Zımpara ve Planya	020502	Planya	KL_MAKINE + KL_MAKINE_KESME	Yok (tekil ürün)
02 Motorlu El Aletleri	0206	Isıl Aletler ve Kompresör	020601	Sıcak Hava Tabancası	KL_MAKINE + KL_MAKINE_ISIL	Yok (tekil ürün)
02 Motorlu El Aletleri	0206	Isıl Aletler ve Kompresör	020602	Sıcak Silikon Tabancası	KL_MAKINE + KL_MAKINE_ISIL	Yok (tekil ürün)
02 Motorlu El Aletleri	0206	Isıl Aletler ve Kompresör	020603	Hava Kompresörü	KL_MAKINE + KL_MAKINE_ISIL	Tank hacmi
02 Motorlu El Aletleri	0207	Akü ve Şarj Cihazı	020701	Akü	KL_AKU	Voltaj × Kapasite
02 Motorlu El Aletleri	0207	Akü ve Şarj Cihazı	020702	Şarj Cihazı	KL_AKU	Voltaj
03 Makine Aksesuarları ve Sarf	0301	Matkap Uçları	030101	Metal Matkap Ucu (HSS)	KL_MATKAP_UCU	Çap
03 Makine Aksesuarları ve Sarf	0301	Matkap Uçları	030102	Beton Matkap Ucu (SDS-Plus)	KL_MATKAP_UCU	Çap × Toplam boy / Çalışma boyu
03 Makine Aksesuarları ve Sarf	0301	Matkap Uçları	030103	Ahşap Matkap Ucu	KL_MATKAP_UCU	Çap
03 Makine Aksesuarları ve Sarf	0301	Matkap Uçları	030104	Seramik-Cam Ucu ve Panç	KL_MATKAP_UCU	Çap
03 Makine Aksesuarları ve Sarf	0301	Matkap Uçları	030105	Matkap Ucu Setleri	KL_SET	Yok (tekil ürün)
03 Makine Aksesuarları ve Sarf	0302	Kesme ve Taşlama Diskleri	030201	Metal ve Inox Kesme Diski	KL_DISK	Disk çapı × Kalınlık
03 Makine Aksesuarları ve Sarf	0302	Kesme ve Taşlama Diskleri	030202	Taşlama Diski	KL_DISK	Disk çapı × Kalınlık
03 Makine Aksesuarları ve Sarf	0302	Kesme ve Taşlama Diskleri	030203	Elmas Kesici Disk	KL_DISK	Disk çapı
03 Makine Aksesuarları ve Sarf	0303	Zımpara	030301	Zımpara Kağıdı (Tabaka / Rulo)	KL_ZIMPARA	Kum numarası × Ölçü
03 Makine Aksesuarları ve Sarf	0303	Zımpara	030302	Cırtlı Zımpara Diski	KL_ZIMPARA	Kum numarası × Ölçü
03 Makine Aksesuarları ve Sarf	0303	Zımpara	030303	Flap (Yaprak) Disk	KL_ZIMPARA	Kum numarası × Ölçü
03 Makine Aksesuarları ve Sarf	0304	Testere Bıçakları	030401	Dekupaj Bıçağı	KL_TESTERE_BICAGI	Çap / Boy × Diş sayısı / TPI
03 Makine Aksesuarları ve Sarf	0304	Testere Bıçakları	030402	Daire Testere Bıçağı	KL_TESTERE_BICAGI	Çap / Boy × Diş sayısı / TPI
03 Makine Aksesuarları ve Sarf	0304	Testere Bıçakları	030403	Tilki Kuyruğu Bıçağı	KL_TESTERE_BICAGI	Çap / Boy × Diş sayısı / TPI
04 Bağlantı Elemanları	0401	Cıvata	040101	Altıbaşlı Cıvata	KL_CIVATA	Diş ölçüsü × Boy
04 Bağlantı Elemanları	0401	Cıvata	040102	İmbus Cıvata	KL_CIVATA	Diş ölçüsü × Boy
04 Bağlantı Elemanları	0401	Cıvata	040103	Havşa Başlı İmbus Cıvata	KL_CIVATA	Diş ölçüsü × Boy
04 Bağlantı Elemanları	0401	Cıvata	040104	Bombe Başlı (Taşıyıcı) Cıvata	KL_CIVATA	Diş ölçüsü × Boy
04 Bağlantı Elemanları	0401	Cıvata	040105	Saplama (Tij / Rod)	KL_CIVATA	Diş ölçüsü × Boy
04 Bağlantı Elemanları	0402	Somun	040201	Altıgen Somun	KL_SOMUN	Diş ölçüsü
04 Bağlantı Elemanları	0402	Somun	040202	Fiberli (Kontra) Somun	KL_SOMUN	Diş ölçüsü
04 Bağlantı Elemanları	0402	Somun	040203	Flanşlı Somun	KL_SOMUN	Diş ölçüsü
04 Bağlantı Elemanları	0402	Somun	040204	Kelebek ve Kör Somun	KL_SOMUN	Diş ölçüsü
04 Bağlantı Elemanları	0402	Somun	040205	Perçin Somun	KL_SOMUN	Diş ölçüsü
04 Bağlantı Elemanları	0403	Pul	040301	Düz Pul	KL_PUL	Nominal ölçü
04 Bağlantı Elemanları	0403	Pul	040302	Geniş Pul	KL_PUL	Nominal ölçü
04 Bağlantı Elemanları	0403	Pul	040303	Yaylı (Grower) Pul	KL_PUL	Nominal ölçü
04 Bağlantı Elemanları	0403	Pul	040304	Tırtıllı Pul	KL_PUL	Nominal ölçü
04 Bağlantı Elemanları	0404	Vida	040401	Sunta ve Ahşap Vidası	KL_VIDA	Vida çapı × Boy
04 Bağlantı Elemanları	0404	Vida	040402	Akıllı (Matkap Uçlu) Vida	KL_VIDA	Vida çapı × Boy
04 Bağlantı Elemanları	0404	Vida	040403	Çatı ve Trapez Vidası	KL_VIDA	Vida çapı × Boy
04 Bağlantı Elemanları	0404	Vida	040404	Alçıpan Vidası	KL_VIDA	Vida çapı × Boy
04 Bağlantı Elemanları	0405	Dübel ve Ankraj	040501	Plastik Dübel	KL_DUBEL	Dübel çapı × Boy
04 Bağlantı Elemanları	0405	Dübel ve Ankraj	040502	Çelik Dübel ve Çakma Ankraj	KL_DUBEL	Dübel çapı × Boy
04 Bağlantı Elemanları	0405	Dübel ve Ankraj	040503	Kimyasal Ankraj	KL_DUBEL	Hacim (kimyasal ankraj)
04 Bağlantı Elemanları	0405	Dübel ve Ankraj	040504	Gazbeton ve Boşluk Dübeli	KL_DUBEL	Dübel çapı × Boy
04 Bağlantı Elemanları	0406	Perçin ve Çivi	040601	Pop Perçin	KL_PERCIN_CIVI	Çap × Boy
04 Bağlantı Elemanları	0406	Perçin ve Çivi	040602	Çivi	KL_PERCIN_CIVI	Çap × Boy
04 Bağlantı Elemanları	0406	Perçin ve Çivi	040603	Kama, Segman ve Pim	KL_PERCIN_CIVI	Çap × Boy
04 Bağlantı Elemanları	0407	Bağlantı Elemanı Setleri	040701	Karışık Cıvata-Somun-Pul Seti	KL_SET	Yok (tekil ürün)
04 Bağlantı Elemanları	0407	Bağlantı Elemanı Setleri	040702	Dübel-Vida Seti	KL_SET	Yok (tekil ürün)
05 Elektrik Malzemeleri	0501	Kablo	050101	Tek Damarlı Kablo (NYA / NYAF)	KL_KABLO	Kesit × Renk × Satış şekli
05 Elektrik Malzemeleri	0501	Kablo	050102	Çok Damarlı Kablo (NYM / TTR)	KL_KABLO	Damar sayısı × Kesit × Satış şekli
05 Elektrik Malzemeleri	0501	Kablo	050103	Data ve Zayıf Akım Kablosu	KL_KABLO	Satış şekli
05 Elektrik Malzemeleri	0502	Anahtar ve Priz	050201	Sıva Altı Anahtar ve Priz	KL_ANAHTAR_PRIZ	Renk
05 Elektrik Malzemeleri	0502	Anahtar ve Priz	050202	Sıva Üstü Anahtar ve Priz	KL_ANAHTAR_PRIZ	Renk
05 Elektrik Malzemeleri	0502	Anahtar ve Priz	050203	Çerçeve ve Kapak	KL_ANAHTAR_PRIZ	Renk × Göz sayısı
05 Elektrik Malzemeleri	0503	Uzatma ve Grup Priz	050301	Grup Priz	KL_UZATMA	Priz sayısı × Kablo boyu
05 Elektrik Malzemeleri	0503	Uzatma ve Grup Priz	050302	Makaralı Uzatma Kablosu	KL_UZATMA	Kablo boyu
05 Elektrik Malzemeleri	0504	Sigorta ve Pano	050401	Otomatik Sigorta (MCB)	KL_SIGORTA	Açma eğrisi × Anma akımı × Kutup sayısı
05 Elektrik Malzemeleri	0504	Sigorta ve Pano	050402	Kaçak Akım Rölesi	KL_SIGORTA	Kutup sayısı × Anma akımı × Kaçak akım hassasiyeti
05 Elektrik Malzemeleri	0504	Sigorta ve Pano	050403	Sigorta Kutusu ve Pano	KL_SIGORTA	Modül sayısı
05 Elektrik Malzemeleri	0505	Aydınlatma	050501	LED Ampul	KL_AYDINLATMA	Duy tipi × Güç × Işık rengi
05 Elektrik Malzemeleri	0505	Aydınlatma	050502	LED Projektör	KL_AYDINLATMA	Güç × Işık rengi
05 Elektrik Malzemeleri	0505	Aydınlatma	050503	Armatür, Spot ve Şerit LED	KL_AYDINLATMA	Güç × Işık rengi
05 Elektrik Malzemeleri	0506	Tesisat Aksesuarı	050601	Klemens ve Buat	KL_TESISAT_AKS	Ölçü
05 Elektrik Malzemeleri	0506	Tesisat Aksesuarı	050602	Kablo Bağı (Cırt Kelepçe)	KL_TESISAT_AKS	Ölçü × Renk
05 Elektrik Malzemeleri	0506	Tesisat Aksesuarı	050603	Kablo Kanalı ve Spiral Boru	KL_TESISAT_AKS	Ölçü × Renk
05 Elektrik Malzemeleri	0506	Tesisat Aksesuarı	050604	İzole Bant	KL_BANT	Renk
05 Elektrik Malzemeleri	0507	Pil ve Ölçü Aletleri	050701	Pil	KL_PIL_OLCU	Pil tipi × Paket adedi
05 Elektrik Malzemeleri	0507	Pil ve Ölçü Aletleri	050702	Multimetre ve Kontrol Kalemi	KL_PIL_OLCU	Yok (tekil ürün)
06 İş Güvenliği (KKD)	0601	Eldiven	060101	Örme Kaplı İş Eldiveni	KL_ELDIVEN	Beden
06 İş Güvenliği (KKD)	0601	Eldiven	060102	Tek Kullanımlık Eldiven	KL_ELDIVEN	Beden
06 İş Güvenliği (KKD)	0601	Eldiven	060103	Deri ve Kaynakçı Eldiveni	KL_ELDIVEN	Beden
06 İş Güvenliği (KKD)	0601	Eldiven	060104	Kesilmeye Dayanıklı Eldiven	KL_ELDIVEN	Beden
06 İş Güvenliği (KKD)	0602	Göz ve Yüz Koruma	060201	Koruyucu Gözlük	KL_KKD	Cam / Vizör rengi
06 İş Güvenliği (KKD)	0602	Göz ve Yüz Koruma	060202	Yüz Siperi ve Kaynak Maskesi	KL_KKD	Yok (tekil ürün)
06 İş Güvenliği (KKD)	0603	Solunum Koruma	060301	Toz Maskesi (FFP)	KL_KKD	Yok (tekil ürün)
06 İş Güvenliği (KKD)	0603	Solunum Koruma	060302	Yarım Yüz Maske ve Filtre	KL_KKD	Beden
06 İş Güvenliği (KKD)	0604	Kulak, Baş ve Yüksekte Çalışma	060401	Kulaklık ve Kulak Tıkacı	KL_KKD	Yok (tekil ürün)
06 İş Güvenliği (KKD)	0604	Kulak, Baş ve Yüksekte Çalışma	060402	Baret	KL_KKD	Renk (baret)
06 İş Güvenliği (KKD)	0604	Kulak, Baş ve Yüksekte Çalışma	060403	Emniyet Kemeri	KL_KKD	Beden
06 İş Güvenliği (KKD)	0605	İş Ayakkabısı ve Kıyafet	060501	İş Ayakkabısı ve Botu	KL_GIYIM	Numara / Beden
06 İş Güvenliği (KKD)	0605	İş Ayakkabısı ve Kıyafet	060502	Reflektörlü Yelek	KL_GIYIM	Numara / Beden × Renk
06 İş Güvenliği (KKD)	0605	İş Ayakkabısı ve Kıyafet	060503	İş Kıyafeti	KL_GIYIM	Numara / Beden × Renk
07 Boya ve Yapı Kimyasalları	0701	Boya	070101	Sprey Boya	KL_BOYA	Renk × Parlaklık
07 Boya ve Yapı Kimyasalları	0701	Boya	070102	Sentetik ve Metal Boya	KL_BOYA	Renk × Ambalaj
07 Boya ve Yapı Kimyasalları	0701	Boya	070103	Su Bazlı İç-Dış Cephe Boyası	KL_BOYA	Renk × Ambalaj
07 Boya ve Yapı Kimyasalları	0701	Boya	070104	Astar, Vernik ve Tiner	KL_BOYA	Ambalaj
07 Boya ve Yapı Kimyasalları	0702	Boya Uygulama Aletleri	070201	Fırça	KL_BOYA_ALET	Genişlik
07 Boya ve Yapı Kimyasalları	0702	Boya Uygulama Aletleri	070202	Rulo ve Boya Teknesi	KL_BOYA_ALET	Genişlik
07 Boya ve Yapı Kimyasalları	0702	Boya Uygulama Aletleri	070203	Spatula, Mala ve Raspa	KL_BOYA_ALET	Genişlik
07 Boya ve Yapı Kimyasalları	0703	Silikon, Köpük ve Yapıştırıcı	070301	Silikon ve Mastik	KL_KIMYASAL	Renk
07 Boya ve Yapı Kimyasalları	0703	Silikon, Köpük ve Yapıştırıcı	070302	Poliüretan Köpük	KL_KIMYASAL	Ambalaj
07 Boya ve Yapı Kimyasalları	0703	Silikon, Köpük ve Yapıştırıcı	070303	Yapıştırıcı (Epoksi, Kontakt, Japon)	KL_KIMYASAL	Ambalaj
07 Boya ve Yapı Kimyasalları	0704	Bantlar	070401	Koli ve Maskeleme Bandı	KL_BANT	Genişlik × Uzunluk
07 Boya ve Yapı Kimyasalları	0704	Bantlar	070402	Çift Taraflı ve Tamir Bandı	KL_BANT	Genişlik × Uzunluk
07 Boya ve Yapı Kimyasalları	0705	Bakım ve Yağlama	070501	Pas Sökücü ve Yağlayıcı Sprey	KL_KIMYASAL	Ambalaj
07 Boya ve Yapı Kimyasalları	0705	Bakım ve Yağlama	070502	Gres ve Makine Yağı	KL_KIMYASAL	Ambalaj
08 Sıhhi Tesisat	0801	Musluk ve Batarya	080101	Batarya (Lavabo / Eviye / Banyo)	KL_TESISAT	Yok (tekil ürün)
08 Sıhhi Tesisat	0801	Musluk ve Batarya	080102	Ara Musluk ve Bahçe Musluğu	KL_TESISAT	Bağlantı ölçüsü
08 Sıhhi Tesisat	0802	Vana ve Bağlantı Parçaları	080201	Küresel Vana	KL_TESISAT	Bağlantı ölçüsü
08 Sıhhi Tesisat	0802	Vana ve Bağlantı Parçaları	080202	Rakor, Nipel, Dirsek, Te	KL_TESISAT	Bağlantı ölçüsü
08 Sıhhi Tesisat	0803	Boru	080301	PPRC Boru ve Ek Parça	KL_TESISAT	Boru çapı
08 Sıhhi Tesisat	0803	Boru	080302	PVC Atık Su Borusu	KL_TESISAT	Boru çapı × Boy
08 Sıhhi Tesisat	0804	Gider ve Sızdırmazlık	080401	Sifon ve Fleks Hortum	KL_TESISAT	Boy
08 Sıhhi Tesisat	0804	Gider ve Sızdırmazlık	080402	Teflon Bant, Keten ve Conta	KL_TESISAT	Yok (tekil ürün)
09 Kapı, Mobilya ve Bağlama Donanımı	0901	Menteşe ve Ray	090101	Kapı ve Dolap Menteşesi	KL_DONANIM	Ölçü × Renk / Kaplama
09 Kapı, Mobilya ve Bağlama Donanımı	0901	Menteşe ve Ray	090102	Çekmece Rayı	KL_DONANIM	Ölçü
09 Kapı, Mobilya ve Bağlama Donanımı	0902	Kilit	090201	Asma Kilit	KL_DONANIM	Ölçü
09 Kapı, Mobilya ve Bağlama Donanımı	0902	Kilit	090202	Kapı Kilidi ve Barel	KL_DONANIM	Ölçü
09 Kapı, Mobilya ve Bağlama Donanımı	0903	Kulp ve Kapı Kolu	090301	Kapı Kolu	KL_DONANIM	Renk / Kaplama
09 Kapı, Mobilya ve Bağlama Donanımı	0903	Kulp ve Kapı Kolu	090302	Mobilya Kulpu	KL_DONANIM	Ölçü × Renk / Kaplama
09 Kapı, Mobilya ve Bağlama Donanımı	0904	Zincir, Halat ve Bağlama	090401	Zincir	KL_BAGLAMA	Kalınlık / Çap × Satış şekli
09 Kapı, Mobilya ve Bağlama Donanımı	0904	Zincir, Halat ve Bağlama	090402	Halat ve İp	KL_BAGLAMA	Kalınlık / Çap × Satış şekli
09 Kapı, Mobilya ve Bağlama Donanımı	0904	Zincir, Halat ve Bağlama	090403	Kanca, Gerdirme ve Kelepçe	KL_BAGLAMA	Kalınlık / Çap
09 Kapı, Mobilya ve Bağlama Donanımı	0904	Zincir, Halat ve Bağlama	090404	Spanzet (Yük Bağlama Kayışı)	KL_BAGLAMA	Yok (tekil ürün)
09 Kapı, Mobilya ve Bağlama Donanımı	0905	Tekerlek	090501	Tekerlek	KL_TEKERLEK	Tekerlek çapı × Montaj tipi
10 Bahçe, Merdiven ve Taşıma	1001	Sulama	100101	Bahçe Hortumu	KL_BAHCE	Hortum çapı × Uzunluk
10 Bahçe, Merdiven ve Taşıma	1001	Sulama	100102	Hortum Bağlantısı ve Sulama Tabancası	KL_BAHCE	Hortum çapı
10 Bahçe, Merdiven ve Taşıma	1002	Bahçe El Aletleri	100201	Budama Makası ve Dal Testeresi	KL_BAHCE	Yok (tekil ürün)
10 Bahçe, Merdiven ve Taşıma	1002	Bahçe El Aletleri	100202	Kürek, Kazma ve Tırmık	KL_BAHCE	Yok (tekil ürün)
10 Bahçe, Merdiven ve Taşıma	1003	Merdiven ve Taşıma	100301	Merdiven	KL_MERDIVEN_TASIMA	Basamak sayısı
10 Bahçe, Merdiven ve Taşıma	1003	Merdiven ve Taşıma	100302	El Arabası ve Taşıma Arabası	KL_MERDIVEN_TASIMA	Yok (tekil ürün)
`;
