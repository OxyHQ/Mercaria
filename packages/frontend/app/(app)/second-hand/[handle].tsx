import { useLocalSearchParams } from 'expo-router';
import { SecondHandScreen } from '@/components/seo/SecondHandScreen';

/** `/second-hand/:handle` — one category of second-hand listings (SEO M6/M7). */
export default function SecondHandCategoryScreen() {
  const { handle } = useLocalSearchParams<{ handle: string }>();
  return <SecondHandScreen category={handle} />;
}
