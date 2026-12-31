/**
 * MyMoments 雙軌照片工具
 * - Google 相簿分享連結（零重複儲存）
 * - 前端 Canvas 輕量縮圖壓縮（長邊 1000px、JPEG 0.78，單張約 120–180KB）
 */
(function (global) {
  function compressImageFile(file, maxDim, quality) {
    const limit = maxDim || 1000;
    const q = quality || 0.78;

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('讀取圖片失敗'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('無法解析此圖片格式'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > limit || h > limit) {
            if (w >= h) {
              h = Math.round((h * limit) / w);
              w = limit;
            } else {
              w = Math.round((w * limit) / h);
              h = limit;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, w);
          canvas.height = Math.max(1, h);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', q);
          const safeName = (file.name || ('moment_' + Date.now())).replace(/\.[^.]+$/, '') + '.jpg';
          resolve({
            type: 'drive',
            filename: safeName,
            mimeType: 'image/jpeg',
            width: canvas.width,
            height: canvas.height,
            dataUrl: dataUrl
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function compressBlob(blob, filename, maxDim, quality) {
    const fileLike = new File([blob], filename || 'photo.jpg', { type: blob.type || 'image/jpeg' });
    return compressImageFile(fileLike, maxDim || 1000, quality || 0.78);
  }

  function getThumbUrl(photo) {
    if (!photo) return '';
    if (photo.thumbUrl) return photo.thumbUrl;
    if (photo.dataUrl) return photo.dataUrl;
    if (photo.url) return photo.url;
    if (photo.driveFileId) return 'https://lh3.googleusercontent.com/d/' + photo.driveFileId + '=w600';
    return '';
  }

  function getFullUrl(photo) {
    if (!photo) return '';
    if (photo.url) return photo.url;
    if (photo.dataUrl) return photo.dataUrl;
    if (photo.thumbUrl) return photo.thumbUrl;
    if (photo.driveFileId) return 'https://lh3.googleusercontent.com/d/' + photo.driveFileId + '=w1600';
    return '';
  }

  global.MyMomentsImages = {
    compressImageFile,
    compressBlob,
    getThumbUrl,
    getFullUrl
  };
})(window);
