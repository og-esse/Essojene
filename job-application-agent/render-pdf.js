ObjC.import('PDFKit');
ObjC.import('AppKit');
function run(argv) {
 const pdf=$.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
 const pages=[];
 for(let index=0;index<Number(pdf.pageCount);index++){
  const page=pdf.pageAtIndex(index);
  const image=page.thumbnailOfSizeForBox($.NSMakeSize(900,1300),$.kPDFDisplayBoxMediaBox);
  const bitmap=$.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation);
  const data=bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG,$.NSDictionary.dictionary);
  const path=argv[1]+'/page-'+(index+1)+'.png';
  data.writeToFileAtomically(path,true);
  const text=ObjC.unwrap(page.string)||'';
  const box=page.boundsForBox($.kPDFDisplayBoxMediaBox);
  const selection=page.selectionForRange($.NSMakeRange(0,text.length));
  const ink=selection.boundsForPage(page);
  const clipped=ink.origin.x < box.origin.x || ink.origin.y < box.origin.y ||
    ink.origin.x+ink.size.width > box.origin.x+box.size.width ||
    ink.origin.y+ink.size.height > box.origin.y+box.size.height;
  pages.push({page:index+1,preview:path,words:text.trim().split(/\s+/).length,text,clipped,
    usedHeight:ink.size.height/box.size.height, bottom:ink.origin.y, top:ink.origin.y+ink.size.height, pageHeight:box.size.height});
 }
 return JSON.stringify(pages);
}
