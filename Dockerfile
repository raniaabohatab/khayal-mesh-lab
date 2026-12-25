FROM public.ecr.aws/lambda/python:3.12
# Open3D needs these system libraries even when it draws nothing.
RUN dnf install -y mesa-libGL libgomp libX11 systemd-libs && dnf clean all
COPY checker/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY khayal_mesh/ khayal_mesh/
COPY checker/ checker/
CMD ["checker.aws.handler"]
