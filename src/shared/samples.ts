// Sample doctor wrap-ups for the demo (mixed Tamil, Hindi, and Kannada + English).
// Kept as string[] in SAMPLE_PLANS for direct compatibility with existing UI callers.

export interface SamplePlanMeta {
  id: string;
  label: string;
  lang: 'ta' | 'hi' | 'kn' | 'en';
  patientName: string;
  transcript: string;
}

export const SAMPLE_PLAN_METADATA: SamplePlanMeta[] = [
  {
    id: 'ta-hero',
    label: 'Lakshmi · BP + Sugar (தமிழ் + English)',
    lang: 'ta',
    patientName: 'Lakshmi',
    transcript:
      'சரி அம்மா, இந்த BP tablet Amlodipine 5 காலையில ஒன்னு… Metformin 500 night-ல சாப்பாட்டுக்கு அப்புறம், ரெண்டு வாரம் இல்ல, ஒரு மாசம். Sugar test next week.',
  },
  {
    id: 'ta-diabetes-chol',
    label: 'Diabetes + Cholesterol (தமிழ் + English)',
    lang: 'ta',
    patientName: 'Lakshmi',
    transcript:
      'Glimepiride 1 mg காலையில சாப்பாட்டுக்கு முன்னாடி, Atorvastatin 10 night-ல ஒன்னு, 30 நாள். HbA1c test, ஒரு மாசத்துல review.',
  },
  {
    id: 'ta-fever',
    label: 'Fever + Cold (தமிழ் + English)',
    lang: 'ta',
    patientName: 'Lakshmi',
    transcript:
      'Paracetamol 650 காய்ச்சல் இருந்தா மூணு வாட்டி, 3 days. Cetirizine 10 ராத்திரி ஒன்னு, 5 நாள்.',
  },
  {
    id: 'hi-hero',
    label: 'Sharma ji · BP + Sugar (हिन्दी + English)',
    lang: 'hi',
    patientName: 'Sharma ji',
    transcript:
      'ठीक है शर्मा जी। यह BP की tablet Amlodipine 5 सुबह एक, Metformin 500 रात को खाने के बाद एक, एक महीने तक। Sugar test next week करवा लीजिए।',
  },
  {
    id: 'kn-hero',
    label: 'Manjunath · BP + Cholesterol (ಕನ್ನಡ + English)',
    lang: 'kn',
    patientName: 'Manjunath',
    transcript:
      'ಸರಿ ಸರ್, ಈ BP tablet Telmisartan 40 ಬೆಳಿಗ್ಗೆ ಒಂದು, Atorvastatin 10 night ಊಟದ ನಂತರ ಒಂದು, ಒಂದು ತಿಂಗಳು. Lipid test next week ಮಾಡಿಸಿ.',
  },
];

export const SAMPLE_PLANS: string[] = SAMPLE_PLAN_METADATA.map((s) => s.transcript);
