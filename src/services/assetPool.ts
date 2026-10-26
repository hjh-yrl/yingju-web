/* 资产图片池（生成后由真实素材 URL 替换） */
import type { AssetKind } from '@/types';

export const IMAGE_POOL: Record<AssetKind, string[]> = {
  场地: [
    'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_26ba400b-5f8a-4d30-b2e6-0fa2073b7d19.jpg',
    'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_6695fb48-cfdb-4e39-b43b-c8b3baf1a7cb.jpg',
    'https://miaoda-image.cdn.bcebos.com/img/corpus/b86d274e90ef440aa1bdb2c228f9b0f0.jpg',
  ],
  人物: [
    'https://miaoda-image.bj.bcebos.com/pexel_round1/01/pexels_805882_4281921.jpg',
    'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_7082c972-e2d1-431a-95d6-60377303a110.jpg',
    'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_58421c3c-fca3-4465-a03f-3a90197c8569.jpg',
  ],
  道具: [
    'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_6f4b1f24-397c-4dc4-8cad-445c027f306f.jpg',
    'https://miaoda-image.cdn.bcebos.com/img/corpus/b86d274e90ef440aa1bdb2c228f9b0f0.jpg',
  ],
};

export const pickImage = (kind: AssetKind, i: number) => IMAGE_POOL[kind][i % IMAGE_POOL[kind].length];

export const KIND_LABEL: Record<AssetKind, string> = { 场地: 'Location', 人物: 'Character', 道具: 'Prop' };
