import os, sys, zipfile, re
import xml.etree.ElementTree as ET

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'

def docx_text(path):
    out = []
    with zipfile.ZipFile(path) as z:
        names = [n for n in z.namelist() if n.startswith('word/') and n.endswith('.xml')]
        targets = ['word/document.xml']
        # include headers/footnotes
        targets += [n for n in names if 'header' in n or 'footer' in n]
        for n in dict.fromkeys(targets):
            if n not in z.namelist():
                continue
            root = ET.fromstring(z.read(n))
            for p in root.iter(W + 'p'):
                line = ''.join(t.text or '' for t in p.iter(W + 't'))
                line = line.strip()
                if line:
                    out.append(line)
    return '\n'.join(out)

def doc_text(path):
    import win32com.client as wc
    import pythoncom
    pythoncom.CoInitialize()
    word = wc.Dispatch('Word.Application')
    word.Visible = False
    doc = word.Documents.Open(os.path.abspath(path), ReadOnly=True)
    try:
        text = doc.Content.Text
    finally:
        doc.Close(False)
        word.Quit()
    return text

def main():
    files = sys.argv[1:]
    for f in files:
        print('=' * 80)
        print('FILE:', f)
        print('=' * 80)
        try:
            if f.lower().endswith('.docx'):
                print(docx_text(f))
            else:
                print(doc_text(f))
        except Exception as e:
            print('ERROR', e)

if __name__ == '__main__':
    main()
